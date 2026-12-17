// The front page for visitors: what a sign-in that came back says (as Notes words it), the address without it, the
// numbers beside the made-up sky, and how a sample account is told apart. The sky itself is drawn as a signed-in one is:
// GET /api/preview gives its subjects and stars as the map reads them. Pure, so test/front.test.mjs runs this file in
// Node with type stripping (only erasable syntax here, and the imports keep their .ts so Node can follow them).
import type { Me, PreviewData, Stage } from './types'
import { LIFE_ORDER, countsText, stageLabel, stageMeans } from './sky.ts'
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

// ---------- the numbers ----------

export type PreviewFigures = {
  total: number
  stages: { stage: Stage; label: string; means: string; count: number }[]
  week: { label: string; value: string }[]
}

/** The numbers beside the sky: how many stars are in each stage, with what the stage means, and this week's revising,
 * sittings and stars healed. An empty sky has them all at zero. */
export function previewFigures(data: PreviewData): PreviewFigures {
  const stages = LIFE_ORDER.map(stage => ({ stage, label: stageLabel(stage), means: stageMeans(stage), count: data.counts[stage] ?? 0 }))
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

/** The sky in words, for the map's screen reader name: "A made-up sky of 28 stars: 12 bright, 6 in trouble, 3 lost, 7
 * not lit." */
export function skySummary(data: PreviewData): string {
  const c = data.counts
  const n = (stage: Stage) => c[stage] ?? 0
  const total = LIFE_ORDER.reduce((sum, stage) => sum + n(stage), 0)
  if (!total) return 'A made-up sky with no stars yet.'
  const counts = {
    bright: n('shining') + n('cooling'), trouble: n('giant') + n('dying'), lost: n('nova') + n('remnant'), notLit: n('new'),
    total, byStage: c,
  }
  return `A made-up sky of ${many(total, 'star', 'stars')}: ${countsText(counts)}.`
}

// ---------- sample accounts ----------

/** A sample account (the preview's "Look around with sample data") has an id of `sample-<number>`. */
export const isSample = (account: Me['account']) => !!account && account.id.startsWith('sample-')

/** Who the waiting card thanks: the display name, trimmed, or the username when it is blank, as Tidal's card does. */
export const waitingName = (account: { displayName?: string | null; username: string }) => account.displayName?.trim() || account.username
