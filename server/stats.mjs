// Scores and suggestions. Only full rounds without hints feed a topic's scores; the first full round of a sitting is the
// "cold" score, the honest measure of what was remembered, and is what latest, the chart and the suggestions use.
const DAY = 86_400_000

export function roundScore(r) {
  return r.total ? r.got / r.total : 0
}

export function sittingSummary(sitting, rounds) {
  const full = rounds.filter(r => r.kind === 'full')
  const cold = full[0] ? roundScore(full[0]) : null
  const best = full.length ? Math.max(...full.map(roundScore)) : null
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

const WEAK = 0.6
const STALE_DAYS = 14
const EXAM_SOON_DAYS = 35

function plural(n, w) { return `${n} ${w}${n === 1 ? '' : 's'}` }

function ago(days) {
  if (days >= 14) return `${Math.floor(days / 7)} weeks`
  if (days >= 7) return 'a week'
  return plural(days, 'day')
}

// A few gentle pointers, most useful first. Each points at one topic so a tap starts it.
export function suggestions(subjects, topics, today = new Date()) {
  const out = []
  const midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())
  const bySubject = new Map(subjects.map(s => [s.id, s]))
  const weakestIn = subjectId => topics
    .filter(t => t.subjectId === subjectId)
    .sort((a, b) => (a.stats.latest ?? -1) - (b.stats.latest ?? -1))[0]

  for (const s of subjects) {
    if (!s.examDate) continue
    const days = Math.round((Date.parse(s.examDate) - midnight) / DAY)
    if (days < 0 || days > EXAM_SOON_DAYS) continue
    const t = weakestIn(s.id)
    if (!t) continue
    out.push({ kind: 'exam', topicId: t.id, subjectId: s.id, weight: 100 - days,
      title: days === 0 ? `${s.code} exam today` : `${s.code} exam in ${plural(days, 'day')}`,
      detail: `Start with ${t.name}` })
  }
  for (const t of topics) {
    if (t.stats.latest != null && t.stats.latest < WEAK) {
      out.push({ kind: 'weak', topicId: t.id, subjectId: t.subjectId, weight: 60 + (WEAK - t.stats.latest) * 50,
        title: `${t.name} ${Math.round(t.stats.latest * 100)}% last time`, detail: bySubject.get(t.subjectId)?.code })
    } else if (t.stats.daysSince != null && t.stats.daysSince >= STALE_DAYS) {
      out.push({ kind: 'stale', topicId: t.id, subjectId: t.subjectId, weight: 40 + Math.min(t.stats.daysSince, 40) / 2,
        title: `${t.name} not tested for ${ago(t.stats.daysSince)}`, detail: bySubject.get(t.subjectId)?.code })
    } else if (t.stats.lastTested == null) {
      out.push({ kind: 'new', topicId: t.id, subjectId: t.subjectId, weight: 30,
        title: `${t.name} never tested`, detail: bySubject.get(t.subjectId)?.code })
    }
  }
  const used = new Set()
  return out
    .sort((a, b) => b.weight - a.weight)
    .filter(s => (used.has(s.topicId) ? false : used.add(s.topicId)))
    .slice(0, 4)
}
