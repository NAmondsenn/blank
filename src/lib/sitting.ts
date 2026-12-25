// A sitting's pure helpers: marking with stars, the rounds and go until, the activity the page sends Tidal's way, the
// countdowns on screen, the heal moment's words and the blank's plan. No DOM here, and only syntax TypeScript can simply
// erase: test/sitting.test.mjs runs this file in Node with type stripping (the imports keep their .ts for Node).
import type { Mark, Mode, Point, RoundDone, RoundKind, RoundSummary, SittingEnd, Stage } from './types'
import { aboutDays, countdownText, stageLabel } from './sky.ts'

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`

// ---------- numbers ----------

/** Marks as words: "3", and a half (a whole slide marked partly) as "2½" or "½". */
export function marksText(got: number): string {
  const whole = Math.floor(got)
  if (got === whole) return String(got)
  return whole ? `${whole}½` : '½'
}

/** The same aloud, for a screen reader: "3", "2 and a half", "a half". */
export function marksSpoken(got: number): string {
  const whole = Math.floor(got)
  if (got === whole) return String(got)
  return whole ? `${whole} and a half` : 'a half'
}

/** The running count while marking: "3 of 6 lit". */
export const litText = (got: number, total: number) => `${marksText(got)} of ${total} lit`
export const litSpoken = (got: number, total: number) => `${marksSpoken(got)} of ${total} lit`

// ---------- marking ----------

/** A tap on a point's star: a point goes lit and back; a whole slide or picture goes lit, half lit, dim. */
export function nextMark(kind: Point['kind'], mark: Mark): Mark {
  if (kind === 'text') return mark === 1 ? 0 : 1
  return mark === 0 ? 1 : mark === 1 ? 0.5 : 0
}

/** A key on the point in focus: G lights it, M dims it, P half lights a whole slide. Anything else is not a mark. */
export function markOfKey(key: string, kind: Point['kind']): Mark | null {
  const k = key.toLowerCase()
  if (k === 'g') return 1
  if (k === 'm') return 0
  if (k === 'p' && kind === 'whole') return 0.5
  return null
}

/** A shift-click: every point from `from` to `to` (in the list's order, either way) takes `mark`. Half lit fits only a
 * whole slide, so a run of it leaves text points as they were. With `from` not in the list, only `to` is marked. */
export function markRange(ids: readonly string[], kinds: Record<string, Point['kind']>, marks: Record<string, Mark>,
  from: string, to: string, mark: Mark): Record<string, Mark> {
  const out = { ...marks }
  const a = ids.indexOf(from)
  const b = ids.indexOf(to)
  if (b < 0) return out
  const [lo, hi] = a < 0 ? [b, b] : [Math.min(a, b), Math.max(a, b)]
  for (let i = lo; i <= hi; i++) {
    const id = ids[i]
    if (mark === 0.5 && kinds[id] !== 'whole') continue
    out[id] = mark
  }
  return out
}

export const gotOf = (marks: Record<string, Mark>) => Object.values(marks).reduce<number>((a, b) => a + b, 0)

// ---------- rounds and go until ----------

/** The go until choices: off, or a full round at 70, 80, 90 or 100%. */
export const TARGETS: (number | null)[] = [null, 70, 80, 90, 100]

/** A round's name in the bar: "Round 2", "Round 3 with hints", "Missed points". */
export function roundLabel(kind: RoundKind, n: number): string {
  if (kind === 'missed') return 'Missed points'
  return kind === 'hints' ? `Round ${n} with hints` : `Round ${n}`
}

/** The points a round missed or got only partly, in its order. */
export const missedIn = (round: RoundDone) => Object.entries(round.results).filter(([, v]) => v < 1).map(([id]) => id)

const score = (r: RoundSummary) => (r.total ? r.got / r.total : 0)
const hits = (r: RoundSummary, target: number) => r.kind === 'full' && score(r) >= target / 100

/** A score (0 to 1) as the whole percentage shown, rounded down, so it never reads as a target it didn't reach or as
 * everything when it wasn't. The nudge takes back what a fraction loses in the sum (0.29 * 100 is just under 29). */
export const percentOf = (score: number) => Math.floor(score * 100 + 1e-6)

/** Whether a full round has reached the go until target (only a full round proves it). */
export const reached = (rounds: readonly RoundSummary[], target: number | null) => target != null && rounds.some(r => hits(r, target))

/** Whether the last round is the first to reach the target: the moment it is reached. */
export function firstReached(rounds: readonly RoundSummary[], target: number | null): boolean {
  const last = rounds[rounds.length - 1]
  return target != null && !!last && hits(last, target) && !rounds.slice(0, -1).some(r => hits(r, target))
}

/** The best full round's score so far, 0 to 1, or null with none. */
export function bestFull(rounds: readonly RoundSummary[]): number | null {
  const full = rounds.filter(r => r.kind === 'full' && r.total > 0)
  return full.length ? Math.max(...full.map(score)) : null
}

/** The stage a full round at `score` (0 to 1) leaves a star in, as the star model has it: the score's colour. */
export function scoreStage(score: number): Stage {
  return score > 0.75 ? 'shining' : score > 0.5 ? 'cooling' : score > 0.25 ? 'giant' : 'dying' // an edge goes to the band below, as in server/stars.mjs
}

/** What a round's result says under its score. */
export function resultLine(round: RoundDone, rounds: readonly RoundDone[], target: number | null, missedCount: number): string {
  if (firstReached(rounds, target)) {
    return `You reached ${target}% in ${many(rounds.filter(r => r.kind === 'full').length, 'round', 'rounds')}.`
  }
  if (round.kind === 'missed') return 'Of the points you missed last time.'
  if (round.kind === 'hints') return "With the headings in front of you. Hint rounds don't change the star."
  return missedCount === 0 ? 'Everything. Clean sweep.' : `${many(missedCount, 'point', 'points')} to go.`
}

/** How go until went, as the finished sitting says it: "You reached 90% in 2 rounds." (the full rounds up to the one
 * that reached it), "You didn't reach 90% this time.", or nothing with no target. */
export function goalLine(rounds: readonly RoundSummary[], target: number | null): string {
  if (target == null) return ''
  const full = rounds.filter(r => r.kind === 'full')
  const at = full.findIndex(r => hits(r, target))
  return at < 0 ? `You didn't reach ${target}% this time.` : `You reached ${target}% in ${many(at + 1, 'round', 'rounds')}.`
}

/** The points still missed after the rounds: missed in the last round that marked them. Text points only, for cards. */
export function stillMissed(points: readonly Point[], rounds: readonly RoundDone[]): Point[] {
  const latest = new Map<string, Mark>()
  for (const r of rounds) for (const [id, v] of Object.entries(r.results)) latest.set(id, v)
  return points.filter(p => p.kind === 'text' && (latest.get(p.id) ?? 1) < 1)
}

// ---------- cards for GetFlashed ----------

/** The most missed points asked about, and cards sent, at once, as the server takes them. */
export const CARDS_AT_ONCE = 200

/** The offer of cards for `missed` points: its button. */
export const offerText = (missed: number) =>
  `Turn ${missed > CARDS_AT_ONCE ? `the first ${CARDS_AT_ONCE} missed points` : many(missed, 'missed point', 'missed points')} into GetFlashed cards`

/** The cards the server drafted (POST /api/cards/drafts) for the points `asked`: written by the account's own AI or cut from
 * the lines themselves (`by`), with what to say of that, and whether asking again may help. A card names the points it covers. */
export type Drafts = { asked: string[]; cards: { front: string; back: string; points: string[] }[]; by: 'ai' | 'lines'; said: string; again: boolean }
export type OfferedCard = { id: string; on: boolean; front: string; back: string }

/** Whether the drafts do for the points missed now: they were asked about every one. A later round may miss others. */
export const draftsCover = (drafts: Drafts | null, missed: readonly Pick<Point, 'id'>[]): boolean =>
  drafts != null && missed.every(p => drafts.asked.includes(p.id))

/** The drafts to offer: those on a point still missed, all of them chosen. A card's id is its place among the drafts, so
 * what the user changes stays with it when a later round has left fewer to offer. */
export function offeredCards(drafts: Drafts, missed: readonly Pick<Point, 'id'>[]): OfferedCard[] {
  const still = new Set(missed.map(p => p.id))
  return drafts.cards.flatMap(({ front, back, points }, i) => (points.some(id => still.has(id)) ? [{ id: String(i), on: true, front, back }] : []))
}

/** Said when GetFlashed, or Tidal or Blank on the way to it, was out of reach: a call that timed out may still have added
 * its cards. */
export const MAY_HAVE_GONE = 'Look in your deck before sending again: some may have gone.'

/** What a send that failed says: that the cards weren't sent, then the server's sentence, which says why (no GetFlashed
 * deck for the subject, GetFlashed out of reach). When some went before it failed (`sent`), the server's sentence says
 * how many, and the page says those are unticked (afterPartSend). Out of reach, a send may have gone anyway. */
export function cardsFailedText(count: number, said: string, sent = 0): string {
  const lost = /(could not|can't) be reached/.test(said)
  const maybe = lost ? ` ${MAY_HAVE_GONE}` : ''
  if (sent > 0) return `${said} Those ${sent} are unticked, so sending again sends only the rest.${maybe}`
  const what = count === 1 ? 'The card' : 'The cards'
  return `${what} ${lost ? 'may not have been sent' : count === 1 ? "wasn't sent" : "weren't sent"}. ${said}${maybe}`
}

/** What the user has changed on the cards offered, by card: kept by the sitting's page, so it stands from a round's result
 * to the finished sitting. A card already sent is one left out. */
export type CardEdits = Record<string, Partial<Pick<OfferedCard, 'on' | 'front' | 'back'>>>
export const withEdits = (cards: readonly OfferedCard[], edits: CardEdits): OfferedCard[] => cards.map(c => ({ ...c, ...edits[c.id] }))

/** The edits after a send that stopped part-way: the first `sent` of those sent (`sentIds`, in order) are unticked, so
 * sending again doesn't add them twice. */
export function afterPartSend(edits: CardEdits, sentIds: readonly string[], sent: number): CardEdits {
  return { ...edits, ...Object.fromEntries(sentIds.slice(0, sent).map(id => [id, { ...edits[id], on: false }])) }
}

/** What the end confirmation says is saved. */
export function endText(rounds: number): string {
  if (!rounds) return 'Nothing has been marked yet, so nothing is saved.'
  return `${rounds === 1 ? '1 round is' : `${rounds} rounds are`} saved. This round's attempt isn't.`
}

// ---------- the clock and Tidal ----------

/** The page tells the server someone is at the sitting at most once a minute. */
export const PING_EVERY_MS = 60_000
/** How long the read step or paper writing vouches for the user with nothing touched: every activity moves
 * Tidal's own check of a long session on, so a page left open must go quiet in the end. */
export const PRESENT_MS = 3 * 60 * 60_000

/** Where the page's activity stands: now, the last activity sent, the last input (a touch, a key, a scroll), and when
 * the read step or paper writing came on screen (null when neither is). */
export type PingState = { now: number; lastPing: number; lastInput: number; steadySince: number | null }

/** Whether the read step or paper writing still counts the user as there: for 3 hours after the step began or the last
 * touch, whichever is later. */
export function presentOnStep({ now, lastInput, steadySince }: PingState): boolean {
  return steadySince != null && now - Math.max(steadySince, lastInput) <= PRESENT_MS
}

/** Whether the page owes the server an activity: someone did something since the last, or the read step or paper
 * writing still counts the user as there. Sent at once as the page is hidden. */
export function owesPing(state: PingState): boolean {
  return state.lastInput > state.lastPing || presentOnStep(state)
}

/** Whether to send the next activity now: one is owed, and at most once a minute. */
export function shouldPing(state: PingState): boolean {
  return state.now - state.lastPing >= PING_EVERY_MS && owesPing(state)
}

/** A countdown on screen: seconds left (null with none set), whether it has run out (the clock keeps going regardless),
 * and the share of it left, 0 to 1, for its ring. */
export function countdown(minutes: number | null, startedAt: number, now: number): { left: number | null; over: boolean; share: number } {
  if (!minutes) return { left: null, over: false, share: 0 }
  const total = minutes * 60
  const left = Math.max(0, total - (now - startedAt) / 1000)
  return { left, over: left <= 0, share: left / total }
}

export const wordCount = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0)

// ---------- the heal moment ----------

/** How the heal moment draws it: the burst of a star healed, dust becoming a star, a star in trouble steadying, a lit
 * star glowing brighter, or the star as it is. */
export type HealArt = 'burst' | 'light' | 'steady' | 'glow' | 'still'

/** The heal moment's words (stars-heal): the tag, the headline after the star's name, the best full round's marks
 * ("4 of 4 this round", null when there was none) and the sentence after them. */
export type HealWords = { art: HealArt; stage: Stage; tag: string; rest: string; got: number | null; total: number | null; next: string }

const LIT = new Set<Stage>(['shining', 'cooling'])
const LOST = new Set<Stage>(['nova', 'remnant'])

/** What a finished sitting did to its star, as the heal moment says it. Hint and missed rounds alone change nothing. */
export function healWords(end: SittingEnd, now: number): HealWords {
  const { before, after } = end
  const stage = after.stage
  const marks = { got: after.lastScore?.got ?? null, total: after.lastScore?.total ?? null }
  const bright = `It should stay bright for ${aboutDays(after.brightFor ?? 0)}.`
  if (!end.rounds.some(r => r.kind === 'full' && r.total > 0)) {
    const next = stage === 'new' ? "Hint rounds don't light a star. Do one full round to light it." : "Hint rounds don't heal a star. Do one full round to heal it."
    return { art: 'still', stage, tag: stageLabel(stage), rest: 'needs a full round', got: null, total: null, next }
  }
  if (LOST.has(stage)) return { art: 'steady', stage, tag: stageLabel(stage), rest: 'needs another go', ...marks, next: 'Read it again and have another go.' }
  const soon = `It ${countdownText(after, now, { short: true })}.`
  if (end.firstLight) {
    const next = stage === 'shining' ? bright : stage === 'cooling' ? 'A full score makes it shine.' : soon
    return { art: 'light', stage, tag: 'Lit', rest: stage === 'shining' ? 'is shining' : 'is lit', ...marks, next }
  }
  if (end.healed) {
    if (stage === 'shining') return { art: 'burst', stage, tag: 'Shining again', rest: 'is healed', ...marks, next: bright }
    return { art: 'burst', stage, tag: 'Cooling', rest: 'is brighter', ...marks, next: 'A full score brings it back to shining.' }
  }
  if (!LIT.has(stage)) return { art: 'steady', stage, tag: stageLabel(stage), rest: 'needs another go', ...marks, next: soon }
  const brighter = after.life > before.life
  if (stage === 'shining') return { art: brighter ? 'glow' : 'still', stage, tag: 'Shining', rest: 'is shining', ...marks, next: bright }
  return { art: brighter ? 'glow' : 'still', stage, tag: 'Cooling', rest: brighter ? 'is brighter' : 'is cooling', ...marks, next: 'A full score brings it back to shining.' }
}

/** A round as a chip (stars-heal): "Round 1" with "2/4", "Hints" or "Missed" for the others, and the same aloud. */
export function roundChip(r: RoundSummary): { label: string; score: string; spoken: string } {
  const label = r.kind === 'full' ? `Round ${r.n}` : r.kind === 'hints' ? 'Hints' : 'Missed'
  const said = r.kind === 'full' ? label : r.kind === 'hints' ? 'With hints' : 'Missed points'
  return { label, score: `${marksText(r.got)}/${r.total}`, spoken: `${said}, ${marksSpoken(r.got)} of ${r.total}` }
}

// ---------- the blank ----------

/** The blank, from "Blank it" to the empty page: every speck has lifted and gone within it. */
export const BLANK_MS = 1400
/** Each word's own drift, from losing focus to gone. */
export const SPECK_MS = 750
const SPREAD_MS = 450 // from the top of the material on screen to its bottom
const JITTER_MS = 180 // so a line doesn't go as one

/** A word on screen as the page measured it: its box, and where it is in its block of text (`node`, `start`, `end`). */
export type WordBox = { text: string; x: number; y: number; w: number; h: number; node: number; start: number; end: number }
/** A piece of the material as it goes: a word or a line, its box, its block of text, when it starts (ms) and how far it
 * drifts (px). */
export type Speck = { text: string; x: number; y: number; w: number; h: number; node: number; delay: number; dx: number; dy: number }

/** The mockups' seeded random numbers, so the same words always go the same way. */
function seeded(seed: number) {
  let s = seed % 2147483647 || 1
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

const delayAt = (y: number, top: number, height: number, jitter: number) =>
  Math.round(Math.min(1, Math.max(0, (y - top) / Math.max(1, height))) * SPREAD_MS + jitter * JITTER_MS)

/**
 * How the material on screen goes: a speck for each word, top first, the stagger spread from `top` over `height` (the
 * material's extent on screen, so a short note takes as long to go as a long one). Past `cap` words each line goes as
 * one (its text as written, spaces and all), and past `cap` lines the rest go plainly with the page. Words come in
 * reading order; `texts` holds each block's text by `node`.
 */
export function speckPlan(words: readonly WordBox[], texts: readonly string[], { cap, height, top = 0 }: { cap: number; height: number; top?: number }): Speck[] {
  let pieces: Omit<Speck, 'delay' | 'dx' | 'dy'>[] = words.map(({ text, x, y, w, h, node }) => ({ text, x, y, w, h, node }))
  if (words.length > cap) {
    pieces = []
    let line: WordBox[] = []
    const close = () => {
      if (!line.length) return
      const first = line[0]
      const last = line[line.length - 1]
      const top = Math.min(...line.map(w => w.y))
      pieces.push({
        text: texts[first.node].slice(first.start, last.end), x: first.x, y: top, node: first.node,
        w: last.x + last.w - first.x, h: Math.max(...line.map(w => w.y + w.h)) - top,
      })
      line = []
    }
    for (const w of words) {
      const prev = line[line.length - 1]
      if (prev && (prev.node !== w.node || Math.abs(prev.y - w.y) > prev.h / 2 || w.x < prev.x)) close()
      line.push(w)
    }
    close()
    pieces = pieces.slice(0, cap)
  }
  const rnd = seeded(pieces.length * 7919 + 17)
  return pieces.map(p => ({ ...p, delay: delayAt(p.y, top, height, rnd()), dx: Math.round((rnd() - 0.5) * 28), dy: -Math.round(26 + rnd() * 46) }))
}

/** A picture on screen goes in `strips` bands, top first: each band's insets in percent of the picture, its start (the
 * stagger spread from `top` over `height`, as the words') and drift. */
export function stripPlan(box: { x: number; y: number; w: number; h: number }, strips: number, height: number, top = 0) {
  const rnd = seeded(Math.round(box.y) * 31 + strips)
  const share = 100 / strips
  return Array.from({ length: strips }, (_, i) => ({
    top: Math.round(i * share * 100) / 100,
    bottom: Math.round((strips - i - 1) * share * 100) / 100,
    delay: delayAt(box.y + i * (box.h / strips), top, height, i / strips),
    dx: Math.round((rnd() - 0.5) * 16),
    dy: -Math.round(20 + rnd() * 30),
  }))
}

// ---------- arriving ----------

/**
 * How a sitting's page opens, from whether the topic has a sitting open and whether the user came by one of the app's own links
 * or buttons (`inApp`). An open sitting is carried on either way, but says it was opened only when the user came that way, so
 * only then does it settle again with Tidal after a leave. With none open, only that way starts one: any other (a
 * reload, a restored tab, a typed or bookmarked address, Back or Forward, the full load of "Sign in again") goes to the
 * topic page instead, whose button starts one. So nothing starts Tidal's timer that the user didn't.
 */
export function sittingArrival(open: boolean, inApp: boolean): { go: 'carry on' | 'start' | 'topic page'; opened: boolean } {
  if (open) return { go: 'carry on', opened: inApp }
  return inApp ? { go: 'start', opened: true } : { go: 'topic page', opened: false }
}

// ---------- carrying on after a reload ----------

/** Where the browser keeps sitting `id`'s round under way, and round `n`'s draft, for `account` (the signed-in account's
 * id): keyed by the account as well as the sitting, so another account on this browser is never shown them. */
export const roundKey = (account: string, id: number) => `blank:round:${account}:${id}`
export const draftKey = (account: string, id: number, n: number) => `blank:draft:${account}:${id}:${n}`

/** What the browser keeps for the account's sitting `id` among `keys`: its round in progress and each round's draft. A
 * sitting's number can be one a deleted star's sitting had, so a new sitting clears these first. */
export function sittingKeys(account: string, id: number, keys: readonly string[]): string[] {
  return keys.filter(k => k === roundKey(account, id) || k.startsWith(`blank:draft:${account}:${id}:`))
}

/** Everything Blank keeps in this browser among `keys`, any account's: signing out removes it all. */
export const blankKeys = (keys: readonly string[]) => keys.filter(k => k.startsWith('blank:'))

/** The round under way, as the page keeps it in the browser so a reload carries on where it was (and never shows the
 * material again in the middle of a blank), with the name of the photo of the user's page if the user sent one. */
export type RoundInProgress = {
  kind: RoundKind; ids: string[]; mode: Mode; phase: 'read' | 'write' | 'mark'; marks: Record<string, Mark>; photo: string | null
  /** The material was read just before it. */
  looked: boolean
}

const KINDS = new Set(['full', 'hints', 'missed'])
const PHASES = new Set(['read', 'write', 'mark'])
// A photo's name as the server makes it: the account's number, 24 hex characters, .jpg.
const PHOTO = /^\d+-[0-9a-f]{24}\.jpg$/

/** The round in progress kept as `raw`, if it is round `n` of this sitting, on points the topic still has. */
export function roundInProgress(raw: string | null, n: number, pointIds: ReadonlySet<string>): RoundInProgress | null {
  let v: unknown
  try { v = JSON.parse(raw ?? '') } catch { return null }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (o.n !== n || !KINDS.has(o.kind as string) || !PHASES.has(o.phase as string) || (o.mode !== 'typed' && o.mode !== 'paper')) return null
  const ids = Array.isArray(o.ids) ? o.ids.filter((id): id is string => typeof id === 'string' && pointIds.has(id)) : []
  if (!ids.length) return null
  const marks: Record<string, Mark> = {}
  if (o.marks && typeof o.marks === 'object') {
    for (const [id, m] of Object.entries(o.marks as Record<string, unknown>)) {
      if (ids.includes(id) && (m === 0 || m === 0.5 || m === 1)) marks[id] = m
    }
  }
  const photo = typeof o.photo === 'string' && PHOTO.test(o.photo) ? o.photo : null
  return { kind: o.kind as RoundKind, ids, mode: o.mode, phase: o.phase as RoundInProgress['phase'], marks, photo, looked: o.looked === true }
}

/** The round under way as it is kept: with its number, its topic and when it was last touched, so that one whose sitting has
 * finished meanwhile can still be found. */
export const keptRound = (n: number, topicId: number, round: RoundInProgress, at: number) => JSON.stringify({ n, topic: topicId, at, ...round })

/** How long a round left behind is worth carrying on, and its photo, which the server removes a day after nothing names it. */
const LEFT_FOR_MS = 14 * 24 * 60 * 60_000
const PHOTO_FOR_MS = 20 * 60 * 60_000

export type LeftRound = { round: RoundInProgress; attempt: string; at: number }

/**
 * What the browser still keeps of the topic from sittings that are no longer open: left overnight, say, so the server
 * finished the sitting while the words were still here. `round` is the newest of them with anything written or marked, to
 * carry on in the topic's next sitting, or null; `keys` are all of theirs, to clear once that has started. `openId` is
 * the topic's open sitting, whose round is not left at all.
 */
export function leftRound(account: string, topicId: number, openId: number | null, pointIds: ReadonlySet<string>, now: number,
  read: (key: string) => string | null, keys: readonly string[]): { round: LeftRound | null; keys: string[] } {
  const mine = `blank:round:${account}:`
  let newest: LeftRound | null = null
  const theirs: string[] = []
  for (const key of keys) {
    const id = key.startsWith(mine) ? Number(key.slice(mine.length)) : NaN
    if (!Number.isInteger(id) || id === openId) continue
    const raw = read(key)
    let kept: { n?: unknown; topic?: unknown; at?: unknown } | null = null
    try { kept = JSON.parse(raw ?? '') } catch { /* not ours to read */ }
    if (kept?.topic !== topicId) continue
    theirs.push(...sittingKeys(account, id, keys))
    const { n, at } = kept
    if (typeof n !== 'number' || typeof at !== 'number' || now - at > LEFT_FOR_MS) continue
    const round = roundInProgress(raw, n, pointIds)
    const attempt = read(draftKey(account, id, n)) ?? ''
    if (!round || round.phase === 'read') continue
    if (now - at > PHOTO_FOR_MS) round.photo = null
    // A later round isn't from memory in its new sitting either: marking the one before it showed the points.
    if (n > 1) round.looked = true
    if (!attempt.trim() && !round.photo && !Object.values(round.marks).some(m => m > 0)) continue
    if (!newest || at > newest.at) newest = { round, attempt, at }
  }
  return { round: newest, keys: theirs }
}
