// What a visitor who has not signed in sees of Blank (GET /api/preview, type PreviewData): a made-up sky and made-up
// numbers for this week, never any account's (his look, 17 December). It is the sample's sky (seed.mjs), seeded afresh
// into a database in memory as it stands at that moment, so it always reads as a sky in use: about 28 topics in three
// subjects across every stage. Since none of it is real, its names show. Nothing here is handed the server's database,
// so no account's rows can reach a visitor.
import { openMemoryDb } from './db.mjs'
import { seedSample } from './seed.mjs'
import { STAGES } from './stars.mjs'
import { accountTopics, skyStar, subjectsOf } from './sky-data.mjs'
import { weekFigures } from './stats.mjs'

const PREVIEW_MS = 60_000

/** The made-up sky at `now`: its subjects and stars as the map draws them, how many stars are in each stage, and this
 * week's stars healed, minutes and sittings. */
export function previewData(now) {
  const db = openMemoryDb()
  try {
    const id = Number(db.run(`insert into accounts (username, display_name, status, sample, created) values ('preview', 'Preview', 'approved', 1, ?)`,
      now).lastInsertRowid)
    seedSample(db, id, now)
    const topics = accountTopics(db, id, now)
    const counts = Object.fromEntries(STAGES.map(stage => [stage, 0]))
    for (const t of topics) counts[t.star.stage] += 1
    const { week, healed } = weekFigures(topics, now)
    return {
      subjects: subjectsOf(db, id, now),
      stars: topics.map(skyStar),
      counts,
      healedThisWeek: healed.count,
      minutesThisWeek: Math.round(week.seconds / 60),
      sittingsThisWeek: week.sittings,
    }
  } finally {
    db.raw.close()
  }
}

/**
 * `compute(at)` worked out at most once a minute: the answer is kept for `ttlMs` and shared by every visitor in that time,
 * so a crowd costs one made-up sky a minute. An answer that throws is not kept.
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
