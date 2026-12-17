import { test } from 'node:test'
import assert from 'node:assert/strict'
import { topicStats, suggestions, mostMissed, sittingSummary, weekFigures } from '../server/stats.mjs'
import { sittingScore } from '../server/stars.mjs'

process.env.TZ = 'Europe/London'

const DAY = 86_400_000
const round = (kind, got, total, created) => ({ kind, got, total, created, results: '{}' })

test('only full rounds feed scores; the first full round of a sitting is its cold score', () => {
  const now = Date.UTC(2026, 11, 14)
  const sittings = [{ id: 1, started: now - 10 * DAY }, { id: 2, started: now - 2 * DAY }]
  const rounds = new Map([
    [1, [round('missed', 3, 3, now - 10 * DAY), round('full', 4, 10, now - 10 * DAY), round('hints', 10, 10, now - 10 * DAY), round('full', 7, 10, now - 10 * DAY)]],
    [2, [round('full', 6, 10, now - 2 * DAY), round('full', 9, 10, now - 2 * DAY)]],
  ])
  const s = topicStats({}, sittings, rounds, now)
  assert.equal(s.latest, 0.6)
  assert.equal(s.best, 0.9)
  assert.deepEqual(s.history.map(h => h.cold), [0.4, 0.6])
  assert.equal(s.history[0].best, 0.7)
  assert.equal(s.daysSince, 2)
})

test("a sitting is scored by the star model's rule: a full round with no points is ignored", () => {
  const s = sittingSummary({ ended: 10 }, [round('full', 0, 0, 1), round('full', 2, 4, 2), round('hints', 4, 4, 3), round('full', 3, 4, 4)])
  assert.equal(s.cold, 0.5)
  assert.equal(s.best, 0.75)
  assert.equal(s.rounds, 4)
})

test('a topic never tested has no scores', () => {
  const s = topicStats({}, [], new Map())
  assert.equal(s.latest, null)
  assert.equal(s.best, null)
  assert.equal(s.lastTested, null)
})

test('suggestions: a near exam points at the weakest topic, then weak, stale and new topics, one per topic', () => {
  const today = new Date(Date.UTC(2026, 11, 14))
  const subjects = [{ id: 1, code: 'CSC2032', examDate: '2027-01-08' }, { id: 2, code: 'CSC2033', examDate: null }]
  const t = (id, subjectId, latest, daysSince, name) => ({ id, subjectId, name, stats: { latest, daysSince, lastTested: daysSince == null ? null : 1 } })
  const topics = [t(1, 1, 0.9, 1, 'Big-O'), t(2, 1, 0.45, 3, 'Dijkstra'), t(3, 2, 0.8, 20, 'Scrum'), t(4, 2, null, null, 'Git')]
  const out = suggestions(subjects, topics, today)
  assert.equal(out[0].title, 'CSC2032 exam in 25 days')
  assert.equal(out[0].topicId, 2)
  assert.deepEqual(out.map(s => s.topicId), [2, 3, 4])
  assert.equal(out[1].title, 'Scrum not tested for 2 weeks')
  assert.equal(out[2].title, 'Git never tested')
})

test("suggestions count an exam's days by the local day, as Tonight does, in summer time too", () => {
  // Half past midnight on 10 June in London is still 9 June in UTC.
  const today = new Date(2026, 5, 10, 0, 30)
  const topics = [{ id: 7, subjectId: 1, name: 'Graphs', stats: { latest: 0.9, daysSince: 1, lastTested: 1 } }]
  const exam = examDate => suggestions([{ id: 1, code: 'CSC2032', examDate }], topics, today)[0].title
  assert.equal(exam('2026-06-11'), 'CSC2032 exam in 1 day')
  assert.equal(exam('2026-06-10'), 'CSC2032 exam today')
  assert.equal(exam('2026-07-15'), 'CSC2032 exam in 35 days')
})

test('most missed counts partly as half a miss', () => {
  const points = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  const rounds = [{ results: JSON.stringify({ a: 0, b: 0.5, c: 1 }) }, { results: JSON.stringify({ a: 0, b: 1 }) }]
  const out = mostMissed(points, rounds)
  assert.deepEqual(out.map(m => [m.point.id, m.missed, m.seen]), [['a', 2, 2], ['b', 0.5, 2]])
})

test("the week's time says whether Tidal counted it: all of this week's sittings, some or none (ruling R22)", () => {
  process.env.TZ = 'Europe/London'
  const now = new Date(2026, 11, 16, 12, 0).getTime() // Wednesday 16 December, noon
  const HOUR = 3_600_000
  let id = 0
  const sitting = (tidal, endedAgo) => {
    const ended = now - endedAgo
    const rounds = [{ n: 1, kind: 'full', got: 3, total: 4, created: ended }]
    return { id: ++id, started: ended - 600_000, ended, seconds: 600, tidal, rounds, score: sittingScore({ ended }, rounds) }
  }
  const inTidal = (...sittings) => weekFigures([{ id: 1, name: 'Heaps', subjectId: 1, sittings }], now).week.inTidal
  assert.equal(inTidal(sitting('counted', HOUR), sitting('counted', 2 * HOUR)), 'all')
  assert.equal(inTidal(sitting('counted', HOUR), sitting('off', 2 * HOUR)), 'some')
  assert.equal(inTidal(sitting('off', HOUR), sitting(null, 2 * HOUR)), 'none')
  assert.equal(inTidal(), 'none')
  // Only this week's sittings: one last week that Tidal didn't count changes nothing.
  assert.equal(inTidal(sitting('off', 8 * 24 * HOUR), sitting('counted', HOUR)), 'all')
})

test("a sitting still open, or finished with no time, says nothing of whether Tidal counted the week (Task 5's M1)", () => {
  process.env.TZ = 'Europe/London'
  const now = new Date(2026, 11, 16, 12, 0).getTime() // Wednesday 16 December, noon
  const HOUR = 3_600_000
  let id = 0
  const rounds = at => [{ n: 1, kind: 'full', got: 3, total: 4, created: at }]
  const done = (tidal, endedAgo, seconds = 600) => {
    const ended = now - endedAgo
    return { id: ++id, started: ended - 600_000, ended, seconds, tidal, rounds: rounds(ended), score: sittingScore({ ended }, rounds(ended)) }
  }
  // Open: no end stored and no time yet; it has a round, so the star model reads it as ended at that round. Its tidal is
  // Tidal's live word for it, which says nothing yet of how it will finish.
  const open = (tidal, roundAgo) => {
    const at = now - roundAgo
    return { id: ++id, started: at - 600_000, ended: null, seconds: 0, tidal, rounds: rounds(at), score: sittingScore({ ended: null }, rounds(at)) }
  }
  const week = (...sittings) => weekFigures([{ id: 1, name: 'Heaps', subjectId: 1, sittings }], now).week
  assert.equal(week(done('counted', 2 * HOUR), open('counting', HOUR)).inTidal, 'all')
  assert.equal(week(done('counted', 2 * HOUR), open('pending', HOUR)).inTidal, 'all')
  assert.equal(week(done('counted', 2 * HOUR), open('off', HOUR)).inTidal, 'all')
  assert.equal(week(done('counted', 2 * HOUR), done('off', HOUR, 0)).inTidal, 'all', 'a finish with no time adds nothing to count')
  assert.equal(week(done('off', 2 * HOUR), open('counting', HOUR)).inTidal, 'none')
  assert.equal(week(done('counted', 3 * HOUR), done('off', 2 * HOUR), open('counting', HOUR)).inTidal, 'some')
  // The open sitting still counts as one of the week's sittings, as before.
  assert.equal(week(done('counted', 2 * HOUR), open('counting', HOUR)).sittings, 2)
})
