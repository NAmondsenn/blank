// The front page for visitors: what a sign-in that came back says (as Notes words it), the address without it, the
// admin's anonymous sky made ready for the map (rulings R4 and R28: places, stages, fades, colours and numbered
// constellations, nothing that names), the numbers beside it, and how a sample account is told apart. Pure, so
// test/front.test.mjs runs this file in Node with type stripping (only erasable syntax here, and the imports keep their
// .ts so Node can follow them).
import type { Me, PreviewData, SkyStar, Stage, StarState, Subject } from './types'
import { countsText, stageLabel } from './sky.ts'
import { durationText } from './tonight.ts'

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`

// ---------- a sign-in that came back ----------

const FAILED = "Signing in didn't finish. Try again."
const BUSY = 'Too many sign-in attempts. Try again in a few minutes.'
const UNREACHABLE = "Tidal can't be reached right now."

/** What the address says about a sign-in that came back (?signin=failed, with reason=busy when one address started too
 * many, or ?signin=unreachable), as a sentence; null for anything else. A declined account is never named (ruling R10). */
export function signinMessage(search: string): string | null {
  const q = new URLSearchParams(search)
  const signin = q.get('signin')
  const reason = q.get('reason')
  if (signin === 'unreachable' || (signin === 'failed' && reason === 'unreachable')) return UNREACHABLE
  if (signin !== 'failed') return null
  return reason === 'busy' ? BUSY : FAILED
}

/** The address without ?signin= and its reason, keeping anything else in it. */
export function withoutSignin(path: string): string {
  const hashAt = path.indexOf('#')
  const hash = hashAt < 0 ? '' : path.slice(hashAt)
  const rest = hashAt < 0 ? path : path.slice(0, hashAt)
  const q = rest.indexOf('?')
  if (q < 0) return path
  const params = new URLSearchParams(rest.slice(q + 1))
  params.delete('signin')
  params.delete('reason')
  const search = params.toString()
  return `${rest.slice(0, q)}${search ? `?${search}` : ''}${hash}`
}

// ---------- the anonymous sky ----------

/** A stage's middle, as the anonymous stars' life: a red giant and a dying star are drawn their size by it. */
const MIDDLE: Record<Stage, number> = { new: 0, shining: 0.875, cooling: 0.625, giant: 0.375, dying: 0.125, nova: 0, remnant: 0 }

/** The admin's sky as the map draws it: each star numbered by its place in the list, nameless, and the stars of one
 * group in one nameless constellation in the group's colour, so its lines join them as the sky's do (ruling R28: two
 * subjects in one colour stay two constellations). */
export function previewSky(data: PreviewData): { subjects: Subject[]; stars: SkyStar[] } {
  const byGroup = new Map<number, number>()
  const subjects: Subject[] = []
  const stars = data.stars.map((s, i): SkyStar => {
    let subjectId = byGroup.get(s.group)
    if (subjectId === undefined) {
      subjectId = byGroup.size + 1
      byGroup.set(s.group, subjectId)
      subjects.push({ id: subjectId, code: '', name: '', colour: s.colour, examDate: null, gone: false, sky: { cx: 0, cy: 0, r: 0 } })
    }
    const star: StarState = {
      stage: s.stage, life: MIDDLE[s.stage] ?? 0, lifeDays: null, daysLeft: null, novaAt: null, fade: s.fade,
      lastTested: null, lastScore: null, brightFor: null,
    }
    return { id: i + 1, subjectId, name: '', x: s.x, y: s.y, star, pointCount: 0, rounds: 0 }
  })
  return { subjects, stars }
}

// ---------- the numbers ----------

/** The stages in a star's life, as the key lists them. */
const LIFE_ORDER: Stage[] = ['new', 'shining', 'cooling', 'giant', 'dying', 'nova', 'remnant']

export type PreviewFigures = {
  total: number
  stages: { stage: Stage; label: string; count: number }[]
  week: { label: string; value: string }[]
}

/** The numbers beside the sky: how many stars are in each stage, and this week's revising, sittings and stars healed.
 * An empty sky has them all at zero. */
export function previewFigures(data: PreviewData): PreviewFigures {
  const stages = LIFE_ORDER.map(stage => ({ stage, label: stageLabel(stage), count: data.counts[stage] ?? 0 }))
  const minutes = Math.max(0, Math.round(data.minutesThisWeek))
  return {
    total: stages.reduce((n, s) => n + s.count, 0),
    stages,
    week: [
      { label: 'Revising this week', value: minutes ? durationText(minutes * 60) : '0m' },
      { label: 'Sittings this week', value: String(data.sittingsThisWeek) },
      { label: 'Healed this week', value: String(data.healedThisWeek) },
    ],
  }
}

/** The sky in words, for the map's screen reader name: "A live sky of 28 stars: 14 bright, 5 in trouble, 3 lost, 6 not
 * lit." */
export function skySummary(data: PreviewData): string {
  const c = data.counts
  const n = (stage: Stage) => c[stage] ?? 0
  const total = LIFE_ORDER.reduce((sum, stage) => sum + n(stage), 0)
  if (!total) return 'A live sky with no stars yet.'
  const counts = {
    bright: n('shining') + n('cooling'), trouble: n('giant') + n('dying'), lost: n('nova') + n('remnant'), notLit: n('new'),
    total, byStage: c,
  }
  return `A live sky of ${many(total, 'star', 'stars')}: ${countsText(counts)}.`
}

// ---------- sample accounts ----------

/** A sample account (the preview's "Look around with sample data") has an id of `sample-<number>`. */
export const isSample = (account: Me['account']) => !!account && account.id.startsWith('sample-')

/** Who the waiting card thanks: the display name, trimmed, or the username when it is blank, as Tidal's card does. */
export const waitingName = (account: { displayName?: string | null; username: string }) => account.displayName?.trim() || account.username
