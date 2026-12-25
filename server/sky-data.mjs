// An account's sky as the pages read it from the database: its subjects with their regions and next exam dates, its
// exams, and every topic with its sittings and the star they make. Places in the sky are given on first read and never
// move after. Every function takes the handle from db.mjs and an account id, and reads that account's rows only; nothing
// here knows about HTTP.
import { subjectSlot, placeStar, lowestFreeSlot } from './sky.mjs'
import { starState, sittingScore } from './stars.mjs'
import { examsAhead, localDate } from './stats.mjs'

const group = (rows, key) => {
  const m = new Map()
  for (const r of rows) {
    if (!m.has(key(r))) m.set(key(r), [])
    m.get(key(r)).push(r)
  }
  return m
}

/** A subject's colour as Tidal gives it and Blank keeps it: #rrggbb. */
export const COLOUR = /^#[0-9a-f]{6}$/i

// A subject deleted in Tidal (gone) keeps its region while it has stars. With none it gives its slot back and leaves the
// sky, so a new subject can take the place; it takes no new topics (server.mjs).
const STARLESS_GONE = 'gone = 1 and not exists (select 1 from topics t where t.subject_id = subjects.id)'

// Every subject in the sky without a region takes its slot's region (the lowest free slot when it has none), and every
// topic without a place gets one in its subject's region. A topic whose subject row is missing is left where it is, so
// one bad row can't stop the account's reads.
export function ensureSky(db, accountId) {
  const freeing = db.all(`select id from subjects where account_id = ? and slot is not null and ${STARLESS_GONE}`, accountId)
  const unslotted = db.all(`select id, slot from subjects where account_id = ? and (slot is null or sky_r is null) and not (${STARLESS_GONE})
    order by id`, accountId)
  const unplaced = db.all('select id, subject_id from topics where account_id = ? and sky_x is null order by id', accountId)
  if (!freeing.length && !unslotted.length && !unplaced.length) return
  db.tx(() => {
    for (const s of freeing) db.run('update subjects set slot = null, sky_cx = null, sky_cy = null, sky_r = null where id = ?', s.id)
    const used = new Set(db.all('select slot from subjects where account_id = ? and slot is not null', accountId).map(s => s.slot))
    for (const s of unslotted) {
      const slot = s.slot ?? lowestFreeSlot(used)
      used.add(slot)
      const { cx, cy, r } = subjectSlot(slot)
      db.run('update subjects set slot = ?, sky_cx = ?, sky_cy = ?, sky_r = ? where id = ?', slot, cx, cy, r, s.id)
    }
    const taken = db.all('select subject_id as subjectId, sky_x as x, sky_y as y from topics where account_id = ? and sky_x is not null', accountId)
    // Every subject with a region, so that each new star keeps out of the parts of the sky the others claim.
    const regions = db.all('select id as subjectId, sky_cx as cx, sky_cy as cy, sky_r as r from subjects where account_id = ? and sky_r is not null', accountId)
    for (const t of unplaced) {
      const region = db.get('select sky_cx as cx, sky_cy as cy, sky_r as r from subjects where id = ? and account_id = ?', t.subject_id, accountId)
      if (!region) continue
      const at = placeStar(region, taken, t.id, { subjectId: t.subject_id, regions })
      taken.push({ ...at, subjectId: t.subject_id })
      db.run('update topics set sky_x = ?, sky_y = ? where id = ?', at.x, at.y, t.id)
    }
  })
}

// The account's subjects in its sky (type Subject): a subject deleted in Tidal only while it has stars. examDate is the day
// of the subject's next exam, coursework aside, and examAt its time.
export function subjectsOf(db, accountId, at) {
  ensureSky(db, accountId)
  const next = new Map(examsAhead(examsOf(db, accountId), at).reverse().map(e => [e.subjectId, e.at])) // the soonest set last
  return db.all(`select * from subjects where account_id = ? and not (${STARLESS_GONE}) order by code`, accountId).map(s => ({
    id: s.id, code: s.code, name: s.name, colour: s.colour, examDate: next.has(s.id) ? localDate(next.get(s.id)) : null, examAt: next.get(s.id) ?? null,
    gone: Boolean(s.gone), sky: { cx: s.sky_cx, cy: s.sky_cy, r: s.sky_r },
  }))
}

// The account's copy of its exams and coursework from Tidal (type Exam).
export function examsOf(db, accountId) {
  return db.all('select * from exams where account_id = ? order by at', accountId).map(e => ({
    id: e.id, subjectId: e.subject_id, kind: e.kind, name: e.name, at: e.at, location: e.location, notes: e.notes, durationMin: e.duration_min,
  }))
}

// One topic's sittings (oldest first) and rounds, grouped by sitting, and each sitting as the star model reads it: only
// the columns the pages use, never a round's attempt (up to 100,000 characters) or photo. Only the
// account's own: another account's topic id reads as a topic with no sittings.
export function topicHistory(db, accountId, topicId) {
  const sittings = db.all('select id, started, ended, seconds, elapsed, target from sittings where topic_id = ? and account_id = ? order by started',
    topicId, accountId)
  const rounds = db.all(`select r.sitting_id, r.n, r.kind, r.mode, r.looked, r.got, r.total, r.created, r.results from rounds r
    join sittings s on s.id = r.sitting_id where s.topic_id = ? and s.account_id = ? order by r.sitting_id, r.n`, topicId, accountId)
  const bySitting = group(rounds, r => r.sitting_id)
  return { sittings, rounds, bySitting, scores: sittings.map(s => sittingScore(s, bySitting.get(s.id) || [])) }
}

// The most of a sitting's writing read at once, in bytes: far more than anyone writes in one sitting, and far less than its
// 200 rounds of up to 100,000 characters could come to, which would be more than the server has memory for.
const WRITING_MOST = 4 * 1024 ** 2

// One sitting's rounds to look back at, in order: each with its marks, its photo's name and what was written in it. The
// writing is read a round at a time up to `most` bytes in all; an attempt past that is null. Only the account's own:
// another account's sitting id reads as a sitting with no rounds.
export function roundsWritten(db, accountId, sittingId, most = WRITING_MOST) {
  const rounds = db.all(`select r.id, r.n, r.kind, r.mode, r.looked, r.got, r.total, r.created, r.photo, r.results, octet_length(r.attempt) as size
    from rounds r join sittings s on s.id = r.sitting_id where r.sitting_id = ? and s.account_id = ? order by r.n`, sittingId, accountId)
  let left = most
  return rounds.map(({ id, size, results, ...r }) => {
    left -= size
    const attempt = !size ? '' : left < 0 ? null : db.get('select attempt from rounds where id = ?', id).attempt
    return { ...r, results: JSON.parse(results), attempt }
  })
}

// Every topic of the account whose subject is there, with its sittings and the star they make at `at`, in three
// queries and without the heavy columns (points, attempts, marks, photos). Each topic:
// { id, subjectId, name, x, y, pointCount, novaSeenAt, sittings: [{ id, started, ended, seconds, tidal, rounds, score }], star }
// A sitting's ended is as stored, null while it is open, when its seconds are the page's clock so far. Its tidal is what Tidal said last ('counted' or 'off' once
// finished; null when it never asked).
export function accountTopics(db, accountId, at) {
  ensureSky(db, accountId)
  const sittings = group(db.all('select id, topic_id, started, ended, seconds, elapsed, tidal from sittings where account_id = ? order by started', accountId), s => s.topic_id)
  const bySitting = group(db.all(`select r.sitting_id, r.n, r.kind, r.looked, r.got, r.total, r.created from rounds r join sittings s on s.id = r.sitting_id
    where s.account_id = ? order by r.sitting_id, r.n`, accountId), r => r.sitting_id)
  // A star's number of points is kept with them (point_count), so the sky never parses every star's points to count them.
  const topics = db.all(`select t.id, t.subject_id, t.name, t.sky_x, t.sky_y, t.nova_seen_at,
    coalesce(t.point_count, case when json_valid(t.points) then json_array_length(t.points) else 0 end) as point_count
    from topics t join subjects s on s.id = t.subject_id and s.account_id = t.account_id where t.account_id = ? order by t.id`, accountId)
  return topics.map(t => {
    const rows = sittings.get(t.id) || []
    const timeline = rows.map(s => {
      const rounds = bySitting.get(s.id) || []
      return { id: s.id, started: s.started, ended: s.ended, seconds: s.ended == null ? s.elapsed : s.seconds, tidal: s.tidal, rounds, score: sittingScore(s, rounds) }
    })
    return {
      id: t.id, subjectId: t.subject_id, name: t.name, x: t.sky_x, y: t.sky_y, pointCount: t.point_count, novaSeenAt: t.nova_seen_at,
      sittings: timeline, star: starState(timeline.map(s => s.score), at),
    }
  })
}

// A topic from accountTopics as the sky draws it (type SkyStar); rounds counts every round of every kind.
export const skyStar = t => ({
  id: t.id, subjectId: t.subjectId, name: t.name, x: t.x, y: t.y, star: t.star, pointCount: t.pointCount,
  rounds: t.sittings.reduce((n, s) => n + s.rounds.length, 0),
})
