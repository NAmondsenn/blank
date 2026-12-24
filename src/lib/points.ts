import type { Block, KeyFact, Point, Slide } from './types'

// Every source is split into points: the things ticked in review. Headings and slide titles are not points; they come
// back as hints.

// A full stop that shortens a word rather than ending a sentence: "Dr.", "e.g.", "Fig.", "et al.", "Edsger W.".
const SHORTENED = /(?:^|[\s(])(?:Dr|Mr|Mrs|Ms|Prof|St|vs|cf|e\.g|i\.e|al|approx|Figs?|Eqs?|Sec|Ch|Vol|pp?)\.$|(?:^|[A-Z][a-z]+\s|[A-Z]\.\s?)[A-Z]\.$/

/** The sentences of a paragraph, each a point. */
export function sentences(text: string) {
  const out: string[] = []
  for (const part of text.split(/(?<=[.!?])\s+(?=[A-Z0-9'"(])/)) {
    const last = out.length - 1
    const before = out[last] ?? ''
    // "No. 7" and "E. F. Codd" are told by what comes next as well.
    const goesOn = SHORTENED.test(before) || (/\bNo\.$/.test(before) && /^\d/.test(part)) || (/(?:^|\s)[A-Z]\.$/.test(before) && /^[A-Z]\.(?:\s|$)/.test(part))
    if (goesOn) out[last] = `${before} ${part}`
    else out.push(part)
  }
  return out.map(s => s.trim()).filter(Boolean)
}

/** A note's sections: each heading and the blocks under it (up to the next heading at its level or above). `key` tells
 * them apart, two with the same words included: the words, and for the second and on, which one it is. */
export function headingRanges(blocks: Block[]) {
  const out: { index: number; text: string; level: number; end: number; key: string }[] = []
  const seen = new Map<string, number>()
  blocks.forEach((b, i) => {
    if (b.type !== 'heading') return
    let end = blocks.findIndex((x, j) => j > i && x.type === 'heading' && x.level <= b.level)
    if (end < 0) end = blocks.length
    const nth = (seen.get(b.text) ?? 0) + 1
    seen.set(b.text, nth)
    out.push({ index: i, text: b.text, level: b.level, end, key: nth === 1 ? b.text : `${b.text}\u0000${nth}` })
  })
  return out
}

/** The words of the sections picked, by their keys. */
export const sectionNames = (keys: readonly string[]) => keys.map(k => k.split('\u0000')[0])

/** The headings a topic can be made from: the first two levels the note uses, whichever they are, and `also`, the one a
 * link named, whatever its level. */
export function headingsToPick(blocks: Block[], also: string | null = null) {
  const ranges = headingRanges(blocks)
  const levels = [...new Set(ranges.map(r => r.level))].sort((a, b) => a - b).slice(0, 2)
  return ranges.filter(r => levels.includes(r.level) || r.key === also)
}

/** What of a note a topic was made from, as the topic keeps it: the sections picked, by their keys (none: the whole note),
 * less any in there that are topics of their own (`without`). A topic from before sections had keys names them by their
 * words (`headings`). */
export type NoteSelection = { sections?: string[] | null; without?: string[]; headings?: string[] | null }

/** Whether a block, by its index, is in the selection: a section's heading is, with everything under it. */
export function inSelection(blocks: Block[], selection: NoteSelection | null): (i: number) => boolean {
  const { sections, without = [], headings } = selection ?? {}
  const ranges = headingRanges(blocks)
  const picked = sections ? ranges.filter(r => sections.includes(r.key)) : headings ? ranges.filter(r => headings.includes(r.text)) : null
  const left = ranges.filter(r => without.includes(r.key))
  const inside = (some: typeof ranges, i: number) => some.some(r => i >= r.index && i < r.end)
  return i => (!picked || inside(picked, i)) && !inside(left, i)
}

/** Each block's points, by its index, under the heading above it (the note's title before the first). */
function blockPoints(title: string, blocks: Block[]): Point[][] {
  let heading = title
  return blocks.map((b, i) => {
    if (b.type === 'heading') { heading = b.text; return [] }
    if (b.type === 'image') return [{ id: `b${i}`, kind: 'whole', heading, text: b.caption || 'Picture', image: b.src }]
    const parts = b.type === 'para' ? sentences(b.text) : [b.text]
    return parts.map((text, j) => ({ id: parts.length > 1 ? `b${i}s${j}` : `b${i}`, kind: 'text', heading, text }))
  })
}

/** A note's points: all of it, or the sections picked, by their keys (headingRanges). */
export function notePoints(title: string, blocks: Block[], sections: string[] | null): Point[] {
  const picked = inSelection(blocks, { sections })
  return blockPoints(title, blocks).filter((_, i) => picked(i)).flat()
}

/** A part of a note that is a topic of its own: its heading (null for what comes before the first), its selection and
 * its points. */
export type NotePart = { heading: string | null; selection: NoteSelection; points: Point[] }

/** A note as several topics, in its order: one for each heading picked, by their keys, or for the whole note one for each
 * there is to pick (headingsToPick) and one for what comes before the first. A point goes to the nearest of those
 * headings above it, so no two topics share one; a heading left with no points makes no topic. */
export function noteParts(title: string, blocks: Block[], sections: string[] | null, also: string | null = null): NotePart[] {
  const heads = sections ? headingRanges(blocks).filter(r => sections.includes(r.key)) : headingsToPick(blocks, also)
  // Whose each block is, by the heading's place in `heads` and one more: a heading inside another takes its blocks back.
  const whose = blocks.map(() => 0)
  heads.forEach((r, h) => whose.fill(h + 1, r.index, r.end))
  const points: Point[][] = [[], ...heads.map(() => [])]
  blockPoints(title, blocks).forEach((some, i) => points[whose[i]].push(...some))
  const part = (heading: string | null, picked: string[] | null, inside: typeof heads, own: Point[]): NotePart =>
    ({ heading, selection: { sections: picked, ...(inside.length ? { without: inside.map(r => r.key) } : {}) }, points: own })
  return [
    ...(sections ? [] : [part(null, null, heads, points[0])]),
    ...heads.map((r, h) => part(r.text, [r.key], heads.filter(o => o.index > r.index && o.index < r.end), points[h + 1])),
  ].filter(p => p.points.length)
}

export function slidePoints(slides: Slide[], chosen: number[]): Point[] {
  const points: Point[] = []
  for (const i of chosen) {
    const s = slides[i]
    if (!s) continue
    const heading = s.title || `Slide ${i + 1}`
    if (s.whole || !s.lines.length) points.push({ id: `s${i}`, kind: 'whole', heading, text: s.title || `Slide ${i + 1}`, slide: i })
    else s.lines.forEach((t, j) => points.push({ id: `s${i}l${j}`, kind: 'text', heading, text: t, slide: i }))
  }
  return points
}

export function factPoints(facts: KeyFact[]): Point[] {
  return facts.map((f, i) => ({
    id: `k${i}`,
    kind: f.image ? 'whole' : 'text',
    heading: f.heading,
    text: f.text || 'Picture',
    ...(f.image ? { image: f.image } : {}),
  }))
}

/** Words to compare by: no short form in brackets, no case, no punctuation. "Cross-site scripting (XSS)" is "cross site
 * scripting". */
const words = (text: string) => text.replace(/\([^)]*\)/g, ' ').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Whether a heading only repeats the topic's name: the same words, or either holding the other as whole words. */
function repeatsName(heading: string, name: string) {
  const a = words(heading)
  const b = words(name)
  if (!a) return true
  return !!b && (` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `))
}

/** The headings in the order they first appear, each once: the hints for a round. A heading that repeats the topic's
 * name tells the user nothing, so it is left out, and there may be none left. */
export function hintsFor(points: Point[], name: string) {
  const seen: string[] = []
  for (const p of points) if (!seen.includes(p.heading) && !repeatsName(p.heading, name)) seen.push(p.heading)
  return seen
}

// ---------- a note written in Blank ----------

/** A written note's caps, as the server keeps them: its lines, each line's characters, and its title's. */
export const NOTE_LINES = 2000
export const NOTE_LINE = 4000
export const NOTE_TITLE = 120

/** A note the user writes in Blank, as blocks: one point per line; a line starting with "#" is a
 * heading ("##" one level down, "###" or more a third), not a point but a hint. Blank lines go, as do a point's own mark
 * ("-", "*" or "•") and a heading with no words. Each point is a bullet, so it stays one point whatever its sentences. */
export function writtenBlocks(text: string): Block[] {
  const blocks: Block[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const heading = /^(#+)\s*(.*)$/.exec(line)
    if (heading) {
      if (heading[2]) blocks.push({ type: 'heading', level: Math.min(heading[1].length, 3), text: heading[2] })
      continue
    }
    const point = line.replace(/^[-*•]\s+/, '')
    if (point) blocks.push({ type: 'bullet', depth: 0, text: point })
  }
  return blocks
}

/** A note written in Blank as its lines again, for the note writer to edit: a heading starts with its "#" ("##" one level
 * down, "###" for any deeper), every other line is a point. What writtenBlocks reads back is the same note. */
export function writtenText(blocks: Block[]): string {
  return blocks.flatMap(b => {
    if (b.type === 'heading') return [`${'#'.repeat(Math.min(Math.max(b.level, 1), 3))} ${b.text}`]
    if (b.type === 'image') return []
    return [b.text]
  }).join('\n')
}

/** Said under a note the writer can't keep as it is, in place of opening it to edit. */
export const CANT_EDIT_NOTE = "This note can't be edited here: it has key facts, pictures or longer paragraphs the note writer can't keep."

/** Whether the note writer keeps a note as it is: its lines, read back, are the same blocks (headings one to three,
 * points that are bullets at the top level, no key-fact marks, no pictures). A note that wouldn't is not offered for
 * editing, so saving a typo fix never drops its marks, nesting or pictures. */
export function canEditWritten(blocks: Block[]): boolean {
  const shape = (b: Block) =>
    b.type === 'heading' ? ['h', b.level, b.text, !!b.keyFact] : b.type === 'bullet' ? ['b', b.depth, b.text, !!b.keyFact] : [b.type, JSON.stringify(b)]
  return JSON.stringify(writtenBlocks(writtenText(blocks)).map(shape)) === JSON.stringify(blocks.map(shape))
}

/** Why a written note can't be saved yet, in a sentence, or null when it can. */
export function writtenProblem(title: string, blocks: Block[]): string | null {
  const name = title.trim()
  if (!name) return 'Give the note a title.'
  if (name.length > NOTE_TITLE) return `A title can be up to ${NOTE_TITLE} characters.`
  if (!blocks.some(b => b.type !== 'heading')) return "Write at least one point: a line that doesn't start with #."
  if (blocks.length > NOTE_LINES) return `A note can hold up to ${NOTE_LINES.toLocaleString('en-GB')} lines.`
  if (blocks.some(b => b.type !== 'image' && b.text.length > NOTE_LINE)) return `A line in a note can be up to ${NOTE_LINE.toLocaleString('en-GB')} characters.`
  return null
}
