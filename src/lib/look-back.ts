// Looking back at a past sitting: its day, time and numbers, what was written in each round, and the round's points by how
// they were marked. Pure, so test/look-back.test.mjs runs this file in Node with type stripping (only erasable syntax here,
// and the imports keep their .ts so Node can follow them).
import type { Mark, Point, RoundBack, RoundKind, RoundSummary, Sitting } from './types'
import { marksSpoken, marksText } from './sitting.ts'
import { noScoreText, sittingWords } from './topic.ts'

/** The sitting's heading, "Tue 15 Dec, 18:05", and the line under it: what its row on the topic's page says, a score that
 * is both its first and its best said once. */
export function lookBackWords(s: Sitting): { when: string; facts: string } {
  const w = sittingWords(s)
  const time = new Date(s.started).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const once = w.memory != null && s.rounds.filter(r => r.kind === 'full').length === 1
  return {
    when: `${w.date}, ${time}`,
    facts: [
      w.best == null ? noScoreText(s.rounds) : w.memory ? `From memory ${w.memory}` : 'Read first',
      w.best != null && !once && `Best ${w.best}`,
      s.rounds.length === 1 ? '1 round' : `${s.rounds.length} rounds`,
      w.time,
    ].filter(Boolean).join(' · '),
  }
}

const NOTES: Record<RoundKind, string> = { full: '', missed: 'Only the points you had missed.', hints: 'With the headings in front of you.' }

/** A round by its number whatever its kind (a chip saying "Missed 3/5" would read as three missed), its score short and in
 * full ("3 of 8 points", and aloud, a half as "a half"), and what kind of round it was unless a plain one. */
export function roundWords(r: RoundSummary): { name: string; short: string; score: string; spoken: string; note: string } {
  const of = `of ${r.total} ${r.total === 1 ? 'point' : 'points'}`
  const got = marksText(r.got)
  return { name: `Round ${r.n}`, short: `${got}/${r.total}`, score: `${got} ${of}`, spoken: `${marksSpoken(r.got)} ${of}`, note: NOTES[r.kind] }
}

/** What there is of the writing in a round: the words as they were laid out, the photo of the page, and a line where there
 * is neither, or where the words are more than the server sends at once. */
export function wrote(r: RoundBack): { text: string; photo: string | null; none: string } {
  const text = (r.attempt ?? '').replace(/^\s*\n/, '').trimEnd()
  const photo = r.photo ? `/api/files/${r.photo}` : null
  const nothing = r.mode === 'paper' ? 'On paper, with no photo of the page.' : 'Nothing was written.'
  return { text, photo, none: r.attempt == null ? 'Too much was written in this sitting to show it all here.' : text || photo ? '' : nothing }
}

export type Marked = { mark: Mark; title: string; points: Point[] }
const TITLES: [Mark, string][] = [[0, 'Missed'], [0.5, 'Partly'], [1, 'Got it']]

/** A round's points by how they were marked, the missed first, each in the topic's order; and how many of the marks are on
 * points no longer in the topic, tidied away since. */
export function byMark(points: readonly Point[], results: Record<string, Mark>): { groups: Marked[]; gone: number } {
  const marks = new Map(Object.entries(results))
  return {
    groups: TITLES.map(([mark, title]) => ({ mark, title, points: points.filter(p => marks.get(p.id) === mark) })).filter(g => g.points.length > 0),
    gone: marks.size - points.filter(p => marks.has(p.id)).length,
  }
}

/** The line for points tidied away since the round, or ''. */
export const goneText = (gone: number) => (gone === 0 ? '' : gone === 1 ? '1 point has been tidied away since.' : `${gone} points have been tidied away since.`)
