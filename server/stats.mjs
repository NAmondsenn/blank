// Scores and the home page's figures. Only full rounds without hints feed a topic's scores; the first full round of a
// sitting is the "cold" score, the honest measure of what was remembered, and is what latest and the chart use.
import { LIVING, STAGES, sittingEffect, sittingScore } from './stars.mjs'

const DAY = 86_400_000

// Cold and best by the star model's one rule (stars.mjs sittingScore), with how many rounds the sitting had.
export function sittingSummary(sitting, rounds) {
  const { cold, best } = sittingScore(sitting, rounds)
  return { cold, best, rounds: rounds.length }
}

// rows: every round of the topic joined with its sitting, oldest first.
export function topicStats(topic, sittings, roundsBySitting, now = Date.now()) {
  const history = []
  let best = null
  let lastTested = null
  for (const s of sittings) {
    const rounds = roundsBySitting.get(s.id) || []
    if (!rounds.length) continue
    const sum = sittingSummary(s, rounds)
    lastTested = Math.max(lastTested || 0, rounds[rounds.length - 1].created)
    if (sum.cold != null) history.push({ at: s.started, cold: sum.cold, best: sum.best })
    if (sum.best != null) best = best == null ? sum.best : Math.max(best, sum.best)
  }
  const latest = history.length ? history[history.length - 1].cold : null
  return {
    latest,
    best,
    lastTested,
    daysSince: lastTested ? Math.floor((now - lastTested) / DAY) : null,
    history: history.slice(-12),
  }
}

// Points missed most often across every round of the topic (any kind: a miss is a miss).
export function mostMissed(points, rounds, limit = 5) {
  const missed = new Map()
  const seen = new Map()
  for (const r of rounds) {
    const res = JSON.parse(r.results)
    for (const [id, v] of Object.entries(res)) {
      seen.set(id, (seen.get(id) || 0) + 1)
      if (v < 1) missed.set(id, (missed.get(id) || 0) + (1 - v))
    }
  }
  return points
    .filter(p => missed.get(p.id))
    .map(p => ({ point: p, missed: missed.get(p.id), seen: seen.get(p.id) }))
    .sort((a, b) => b.missed - a.missed)
    .slice(0, limit)
}

// ---------- the home page's figures ----------
// Days and weeks are local time: the server runs on Europe/London, and "this week" starts on Monday at 00:00.

export function dayStart(at) {
  const d = new Date(at)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function weekStart(now) {
  const d = new Date(dayStart(now))
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d.getTime()
}

const pad = n => String(n).padStart(2, '0')
export function localDate(at) {
  const d = new Date(at)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export const todayLabel = now => new Date(now).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })

/** How long an exam is taken to last when Tidal has no length for it, in minutes. */
const EXAM_MIN = 180

/** When an exam is over: after its length; one at midnight (no time of day given) at the end of its day. */
function overAt(exam) {
  if (exam.at !== dayStart(exam.at)) return exam.at + (exam.durationMin ?? EXAM_MIN) * 60_000
  const day = new Date(exam.at)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime()
}

/** The exams (coursework aside) not over yet, soonest first. */
export const examsAhead = (exams, now) => exams.filter(e => e.kind === 'exam' && overAt(e) > now).sort((a, b) => a.at - b.at)

// The soonest exam not over yet, with how many days away it is (0 today, 1 tomorrow).
export function nextExam(exams, now) {
  const next = examsAhead(exams, now)[0]
  return next ? { ...next, days: Math.max(0, Math.round((dayStart(next.at) - dayStart(now)) / DAY)) } : null
}

// How the sky stands. Shining and cooling stars are bright, red giants and dying stars in trouble, supernovas and
// remnants lost. first: the living star that goes supernova first. stars: [{ id, name, star }]
export function brightFigures(stars) {
  const n = (...stages) => stars.filter(s => stages.includes(s.star.stage)).length
  const left = s => s.star.life * s.star.lifeDays
  const first = stars.filter(s => LIVING.has(s.star.stage)).reduce((a, s) => (!a || left(s) < left(a) ? s : a), null)
  return {
    bright: n('shining', 'cooling'), total: stars.length, trouble: n('giant', 'dying'), lost: n('nova', 'remnant'), notLit: n('new'),
    first: first && { id: first.id, name: first.name, daysLeft: first.star.daysLeft },
  }
}

// This week's revising: time, sittings and subjects, the longest sitting, whether Tidal counted that time, and the stars
// healed. A sitting belongs to the week it ended in (one still open, to the week of its last round), and counts once it
// has a round or some time. inTidal: whether Tidal counted 'all', 'some' or 'none' of the time of the week's finished
// sittings, or null with none to say it of. One still open has Tidal's live word, not how it will finish, and one finished
// with no time adds nothing to count, so neither has a say.
// topics: [{ id, name, subjectId, sittings: [{ ended, seconds, tidal, rounds: [], score }] }], ended as stored (null while
// open, its seconds then the page's clock so far), score as stars.mjs reads a sitting.
export function weekFigures(topics, now) {
  const from = weekStart(now)
  const done = []
  for (const t of topics) {
    for (const s of t.sittings) {
      const end = s.score.ended
      if (end != null && end >= from && end <= now && (s.rounds.length || s.seconds)) done.push({ t, s, end })
    }
  }
  done.sort((a, b) => a.end - b.end)
  const longest = done.reduce((a, x) => (x.s.seconds > 0 && (!a || x.s.seconds >= a.s.seconds) ? x : a), null)
  const timed = done.filter(x => x.s.ended != null && x.s.seconds > 0)
  const counted = timed.filter(x => x.s.tidal === 'counted').length
  const inTidal = !timed.length ? null : counted === timed.length ? 'all' : counted ? 'some' : 'none'

  const heals = []
  for (const { t, s, end } of done) {
    if (s.score.cold == null) continue
    const { before, after, healed } = sittingEffect(t.sittings.map(x => x.score), s.score)
    if (healed) heals.push({ t, s, end, from: before.stage, to: after.stage })
  }
  heals.reverse() // newest first
  const jump = h => STAGES.indexOf(h.from) - STAGES.indexOf(h.to)
  const biggest = heals.reduce((a, h) => (!a || jump(h) > jump(a) ? h : a), null)
  const names = [...new Set(heals.map(h => h.t.name))]
  return {
    week: {
      seconds: done.reduce((n, x) => n + x.s.seconds, 0), sittings: done.length, subjects: new Set(done.map(x => x.t.subjectId)).size,
      longest: longest && { seconds: longest.s.seconds, at: longest.end }, inTidal,
    },
    healed: {
      count: new Set(heals.map(h => h.t.id)).size, names,
      last: heals[0] ? { name: heals[0].t.name, at: heals[0].end, got: heals[0].s.score.got, total: heals[0].s.score.total } : null,
      biggest: biggest && { name: biggest.t.name, from: biggest.from, to: biggest.to },
    },
  }
}

// Supernovas the user hasn't been shown: gone in the last 14 days, later than the user last saw one go on that star. Newest first.
// topics: [{ id, star, novaSeenAt }]
export function novaUnseen(topics, now) {
  return topics
    .filter(t => t.star.novaAt != null && t.star.novaAt <= now && t.star.novaAt >= now - 14 * DAY)
    .filter(t => t.novaSeenAt == null || t.star.novaAt > t.novaSeenAt)
    .sort((a, b) => b.star.novaAt - a.star.novaAt)
    .map(t => t.id)
}
