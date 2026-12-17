// What a visitor who has not signed in sees of Blank (GET /api/preview, type PreviewData): the admin's sky as anonymous
// stars, each only a place, a stage, how far it has faded, its subject's colour and which constellation it is in, with how
// many stars are in each stage and three numbers for this week. Nothing that names or contains a topic, point, source,
// subject or exam leaves this file: every value is a number worked out here, a stage from the star model's own list, or a
// colour checked to be #rrggbb (anything else is swapped for a plain one, so no text stored as a colour can pass). The
// constellation is a small number counted here (ruling R28), never a subject's id.
import { STAGES } from './stars.mjs'
import { COLOUR, accountTopics } from './sky-data.mjs'
import { weekFigures } from './stats.mjs'

// The mockups' dim text colour, for a subject whose colour is not one.
const PLAIN = '#a3a8cf'
const PREVIEW_MS = 60_000

/**
 * The preview of account `accountId` (the admin's) at `now`; zeros and an empty sky for null (an admin who has never
 * signed in) or an account with no stars.
 */
export function previewData(db, accountId, now) {
  const counts = Object.fromEntries(STAGES.map(stage => [stage, 0]))
  if (accountId === null || accountId === undefined) return { stars: [], counts, healedThisWeek: 0, minutesThisWeek: 0, sittingsThisWeek: 0 }
  const colours = new Map(db.all('select id, colour from subjects where account_id = ?', accountId).map(s => [s.id, s.colour]))
  const topics = accountTopics(db, accountId, now)
  const placed = []
  for (const topic of topics) {
    const stage = STAGES.find(each => each === topic.star.stage)
    if (!stage || !Number.isFinite(topic.x) || !Number.isFinite(topic.y)) continue
    counts[stage] += 1
    const colour = colours.get(topic.subjectId)
    placed.push({
      subjectId: topic.subjectId,
      x: topic.x,
      y: topic.y,
      stage,
      fade: Math.round(topic.star.fade * 1000) / 1000,
      colour: typeof colour === 'string' && COLOUR.test(colour) ? colour.toLowerCase() : PLAIN,
    })
  }
  // By place, so the order says nothing about when each was made; then each subject's stars are one constellation,
  // numbered 1, 2, 3 as each first appears in that order (ruling R28), so two subjects in one colour stay two and the
  // number carries no id. The subject's id stays here.
  placed.sort((a, b) => a.x - b.x || a.y - b.y)
  const groups = new Map()
  const stars = placed.map(({ subjectId, ...star }) => {
    if (!groups.has(subjectId)) groups.set(subjectId, groups.size + 1)
    return { ...star, group: groups.get(subjectId) }
  })
  const { week, healed } = weekFigures(topics, now)
  return { stars, counts, healedThisWeek: healed.count, minutesThisWeek: Math.round(week.seconds / 60), sittingsThisWeek: week.sittings }
}

/**
 * `compute(at)` worked out at most once a minute: the answer is kept for `ttlMs` and shared by every visitor in that time,
 * so a crowd costs one pass over the admin's sky. An answer that throws is not kept.
 */
export function previewCache({ compute, ttlMs = PREVIEW_MS, now = Date.now }) {
  let kept = null
  return function preview() {
    const at = now()
    if (kept && at - kept.at < ttlMs) return kept.body
    const body = compute(at)
    kept = { at, body }
    return body
  }
}
