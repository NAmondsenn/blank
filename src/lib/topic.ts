// A star's own page and a new star: the life chart's shape (a line that falls between sittings and goes straight up at
// each one, over quiet stage bands), what each sitting's row says, the points' words, the names a new star starts with,
// a note's headings as a topic each, and a PDF's failures as sentences. Pure, so test/topic.test.mjs runs this file in
// Node with type stripping (only erasable syntax here, and the imports keep their .ts so Node can follow them).
import type { Block, OpenSitting, Point, RoundSummary, Sitting, Stage } from './types'
import { ApiError } from './api.ts'
import { noteParts } from './points.ts'
import { marksText } from './sitting.ts'
import { stageLabel } from './sky.ts'
import { durationText } from './tonight.ts'
import { PdfReadError } from './pdf-error.ts'

const DAY = 86_400_000
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`
const tenth = (v: number) => Math.round(v * 10) / 10
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** A topic's colour when its subject can't be read. */
export const UNKNOWN_COLOUR = '#a3a8cf'

// ---------- the life chart ----------

/** The chart's size in pixels and the room kept round the plot for its dates and stage names. */
export type ChartBox = { width: number; height: number; top: number; right: number; bottom: number; left: number }
export type LifeChart = {
  /** The line as an SVG path, empty when there is nothing to draw (a star never lit in the window). */
  line: string
  /** Each sitting that counted, where the line lands after it; first: the star's first light. */
  jumps: { x: number; y: number; first: boolean }[]
  /** The four living stages as bands behind the line, shining at the top, each a quarter of life. */
  bands: { stage: Stage; label: string; y: number; h: number }[]
  /** Dates along the bottom, evenly spaced, the last one "Today". */
  ticks: { x: number; label: string }[]
  /** Where the line ends, now. */
  now: { x: number; y: number } | null
}

const BANDS: Stage[] = ['shining', 'cooling', 'giant', 'dying']

/** How many sittings that counted the life line shows as jumps: two points at the same moment are one. */
const jumpCount = (points: readonly { at: number }[]) => points.reduce((n, p, i) => (i > 0 && points[i - 1].at === p.at ? n + 1 : n), 0)

/** Whether the star was lit before the line's window: it has more sittings that counted (cold scores) than the line has
 * jumps, so one of them ended before the window began. */
export const litBeforeWindow = (points: readonly { at: number }[], counted: number) => counted > jumpCount(points)

/**
 * The life chart of a star: its life over the last `days` days (`points` from GET /api/topics/:id, oldest first, a pair
 * at the same moment at each sitting that counted) drawn in `box`. A star first lit inside the window starts its line
 * at that sitting (litBefore false); before it there was no star to draw.
 */
export function lifeChart(points: readonly { at: number; life: number }[], opts: { now: number; box: ChartBox; litBefore: boolean; days?: number; ticks?: number }): LifeChart {
  const { now, box, litBefore } = opts
  const days = opts.days ?? 60
  const from = now - days * DAY
  const w = box.width - box.left - box.right
  const h = box.height - box.top - box.bottom
  const x = (at: number) => tenth(box.left + clamp((at - from) / (now - from), 0, 1) * w)
  const y = (life: number) => tenth(box.top + (1 - clamp(life, 0, 1)) * h)

  // A star lit inside the window: drop everything before its first jump, and the jump's low point.
  let kept = [...points]
  let firstAt: number | null = null
  if (!litBefore) {
    const i = kept.findIndex((p, j) => j > 0 && kept[j - 1].at === p.at)
    if (i < 0) kept = []
    else {
      firstAt = kept[i].at
      kept = kept.slice(i)
    }
  }

  const line = kept.map((p, i) => `${i ? 'L' : 'M'}${x(p.at)} ${y(p.life)}`).join('')
  const jumps: LifeChart['jumps'] = []
  kept.forEach((p, i) => {
    const after = i > 0 && kept[i - 1].at === p.at
    const first = i === 0 && firstAt === p.at
    if (after || first) jumps.push({ x: x(p.at), y: y(p.life), first: first && !after })
  })
  const last = kept[kept.length - 1]

  const bands = BANDS.map((stage, i) => ({ stage, label: stageLabel(stage), y: tenth(box.top + (i * h) / 4), h: tenth(h / 4) }))
  const n = Math.max(2, opts.ticks ?? 5)
  const ticks = Array.from({ length: n }, (_, i) => {
    const at = from + ((now - from) * i) / (n - 1)
    return { x: tenth(box.left + (w * i) / (n - 1)), label: i === n - 1 ? 'Today' : new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) }
  })
  return { line, jumps, bands, ticks, now: last ? { x: x(last.at), y: y(last.life) } : null }
}

/** A stage as "it is … now" says it, with its article where it needs one. */
const NOW_WORDS: Record<Stage, string> = {
  new: 'not lit yet', shining: 'shining', cooling: 'cooling', giant: 'a red giant', dying: 'dying', nova: 'a supernova', remnant: 'a remnant',
}

/** The life chart in a sentence, for a screen reader: how many sittings counted in the window and how the star is now. */
export function lifeSaid(lit: boolean, sittings: number, stage: Stage): string {
  if (!lit) return 'Its life over the last 60 days: not lit yet.'
  return `Its life over the last 60 days: ${many(sittings, 'sitting', 'sittings')} counted, and it is ${NOW_WORDS[stage]} now.`
}

// ---------- sittings ----------

/** A sitting's day: "Tue 15 Dec". */
const dayText = (at: number) => new Date(at).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

const score = (r: { got: number; total: number }) => `${marksText(r.got)} of ${r.total}`

/** A sitting as its row says it: its day, its first full round when it was from memory and its best ("3 of 4", null for a
 * sitting of hint rounds only, which has no score), how many rounds and how long. */
export function sittingWords(s: Sitting): { date: string; memory: string | null; best: string | null; rounds: string; time: string } {
  const full = s.rounds.filter(r => r.kind === 'full' && r.total > 0)
  let top = full[0]
  for (const r of full) if (r.got / r.total > top.got / top.total) top = r
  const counted = s.cold != null && full.length > 0
  return {
    date: dayText(s.started),
    memory: counted && s.memory ? score(full[0]) : null,
    best: counted ? score(top) : null,
    rounds: String(s.rounds.length),
    time: durationText(s.seconds),
  }
}

/** What stands for the scores of a sitting with no full round. */
export const noScoreText = (rounds: readonly RoundSummary[]) => (rounds.every(r => r.kind === 'hints') ? 'Hint rounds only' : 'No full round')

/** The sitting still open, under way: its day, its rounds so far and its clock, no score yet. */
export function openSittingWords(open: OpenSitting): { date: string; rounds: string; time: string } {
  return { date: dayText(open.started), rounds: String(open.rounds.length), time: durationText(open.elapsed) }
}

// ---------- points ----------

/** How often a point was missed: "3 of 5 rounds" (a half missed counts a half, so the total is rounded). */
export const missedText = (m: { missed: number; seen: number }) => `${Math.round(m.missed)} of ${many(m.seen, 'round', 'rounds')}`

const isPicture = (p: Point) => p.kind === 'whole' && !!p.image
const caption = (p: Point) => (p.text && p.text !== 'Picture' ? `Picture: ${p.text}` : 'A picture')

/** A point as its heading's list shows it: its text, a whole slide by its number ("Whole slide 4", so two under one
 * heading are told apart), or a picture by its caption. */
export function pointText(p: Point): string {
  if (p.kind === 'text') return p.text
  if (isPicture(p)) return caption(p)
  if (p.slide != null) return `Whole slide ${p.slide + 1}`
  return p.text || 'The whole slide'
}

/** A point out of its heading's list, as the most missed list shows it: a whole slide by its title and number. */
export function missedPointText(p: Point): string {
  if (p.kind === 'text' || isPicture(p)) return pointText(p)
  const whole = p.slide != null ? `whole slide ${p.slide + 1}` : 'the whole slide'
  return p.heading ? `${p.heading}, ${whole}` : `${whole[0].toUpperCase()}${whole.slice(1)}`
}

/** Whether tidying can join point `i` with the next: two points of text under the same heading. */
export function canJoin(points: readonly Point[], i: number): boolean {
  const a = points[i]
  const b = points[i + 1]
  return !!a && !!b && a.kind === 'text' && b.kind === 'text' && a.heading === b.heading
}

/** The points with point `i` and the next joined into one; the list as it was when canJoin says they can't be. */
export function joinPoints(points: readonly Point[], i: number): readonly Point[] {
  if (!canJoin(points, i)) return points
  const a = points[i]
  return [...points.slice(0, i), { ...a, text: `${a.text} ${points[i + 1].text}` }, ...points.slice(i + 2)]
}

// ---------- a new star's name ----------

/** The longest name a star may have (the server's limit). */
export const NAME_MAX = 120

/** The most points a star can have: the server's cap. */
export const POINTS_MAX = 2000
/** The plain line under a pick of more than POINTS_MAX points, whose Continue (or Add the star) is held back; '' within it. */
export const tooManyPoints = (count: number) => (count > POINTS_MAX ? 'A topic can have up to 2,000 points. Pick fewer to go on.' : '')
/** A count of points as a new star's steps say it beside the cap's line, written as that line writes 2,000: "1 point",
 * "2,345 points". */
export const pointsText = (count: number) => (count === 1 ? '1 point' : `${count.toLocaleString('en-GB')} points`)
/** The line under a new star's name: "1 point to recall.", "2,345 points to recall.". */
export const pointsToRecall = (count: number) => `${pointsText(count)} to recall.`

/** Slides as ranges, numbered from 1: "1–3, 5, 7–9". */
export function rangeLabel(xs: readonly number[]): string {
  if (!xs.length) return ''
  const parts: string[] = []
  let start = xs[0]
  let prev = xs[0]
  for (const x of [...xs.slice(1), Infinity]) {
    if (x === prev + 1) {
      prev = x
      continue
    }
    parts.push(start === prev ? `${start + 1}` : `${start + 1}–${prev + 1}`)
    start = prev = x
  }
  return parts.join(', ')
}

/** A name that fits `max` characters: as it is, or cut at a word with an ellipsis. */
export function starName(name: string, max = NAME_MAX): string {
  const s = name.replace(/\s+/g, ' ').trim()
  if (s.length <= max) return s
  const room = s.slice(0, max - 1)
  const space = room.lastIndexOf(' ')
  const atWord = s[max - 1] === ' ' ? room : space > max / 2 ? room.slice(0, space) : room
  return `${atWord.replace(/[\s,;:.–-]+$/, '')}…`
}

/** A star from slides: the PDF's title and which slides, "Week 7 MST, slides 1–3, 6", the title cut to make room. */
export function slidesName(title: string, chosen: readonly number[]): string {
  if (!chosen.length) return starName(title)
  const suffix = chosen.length === 1 ? `, slide ${chosen[0] + 1}` : `, slides ${rangeLabel(chosen)}`
  if (suffix.length > NAME_MAX / 2) return starName(`${title}${suffix}`)
  return `${starName(title, NAME_MAX - suffix.length)}${suffix}`
}

/** A star from a note: the one section picked, else the note's title without its week ("Week 3: "). */
export function noteName(title: string, sections: readonly string[] | null): string {
  return starName(sections?.length === 1 ? sections[0] : title.replace(/^Week \d+:\s*/, ''))
}

// ---------- a topic for each heading ----------

/** One of the topics a note makes when each of its headings is one, before they are added: its name, whether it is what
 * comes before the first heading, what of the note it is made from, its points, and whether the user ticked or unticked
 * it (null: neither). */
export type EachTopic = { name: string; start: boolean; selection: unknown; points: Point[]; on: boolean | null }

/** The most topics that can be added at once: the server's cap. */
export const EACH_MAX = 100

/** A note's headings as a topic each (the ones picked, or for the whole note every one there is to pick, `also` included),
 * named after them; what comes before the first is named after the note. */
export function eachHeading(note: { id: number; title: string; blocks: Block[] }, sections: string[] | null, also: string | null = null): EachTopic[] {
  return noteParts(note.title, note.blocks, sections, also).map(p => ({
    name: noteName(note.title, p.heading == null ? null : [p.heading]), start: p.heading == null, selection: { note: note.id, ...p.selection }, points: p.points, on: null,
  }))
}

const nameKey = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase()
/** The names a subject's topics have, to look one up whatever its case or spacing. */
export const namesTaken = (names: readonly string[]): ReadonlySet<string> => new Set(names.map(nameKey))

/** Whether topics sent with no reply went in after all, by the names their subject had as they were sent and has now: they go
 * in together or not at all, so every name that was new to it is there. */
export function wentIn(sent: readonly string[], had: ReadonlySet<string>, now: ReadonlySet<string>): boolean {
  const added = sent.map(nameKey).filter(name => !had.has(name))
  return added.length > 0 && added.every(name => now.has(name))
}

/** How one of them stands: whether it will be added, whether it can be, and the line under its name. One by a name the
 * subject has already is left out until the user ticks it, so a note come back to adds only what is new. */
export function eachRow(t: EachTopic, taken: ReadonlySet<string>): { on: boolean; can: boolean; says: string } {
  const count = `${pointsText(t.points.length)}${t.start ? ' from before the first heading' : ''}`
  if (t.points.length > POINTS_MAX) return { on: false, can: false, says: `${count}. A topic can have up to 2,000.` }
  const had = taken.has(nameKey(t.name))
  const on = t.on ?? !had
  return { on, can: true, says: had ? `${count}. You already have a topic with this name.` : on && !t.name.trim() ? `${count}. It needs a name.` : count }
}

/** The button that adds them: how many, whether they can be added yet, its words, and the line over it when there are too
 * many. */
export function addEach(topics: readonly EachTopic[], taken: ReadonlySet<string>): { count: number; ready: boolean; label: string; says: string } {
  const adding = topics.filter(t => eachRow(t, taken).on)
  const count = adding.length
  return {
    count,
    ready: count > 0 && count <= EACH_MAX && adding.every(t => t.name.trim()),
    label: count ? `Add ${many(count, 'topic', 'topics')}` : 'Add the topics',
    says: count > EACH_MAX ? `You can add up to ${EACH_MAX} topics at once. Untick some to go on.` : '',
  }
}

// ---------- a PDF's failures ----------

const PDF_FAILED = "That PDF couldn't be read. Try saving it again as a PDF."

/** Why adding a PDF failed, as a sentence: the server's words, the reader's, or a plain one in place of pdf.js's or the
 * browser's own. */
export function uploadErrorText(e: unknown): string {
  if (e instanceof ApiError || e instanceof PdfReadError) return e.message
  return PDF_FAILED
}
