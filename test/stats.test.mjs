import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lastTested, mostMissed, sittingSummary, weekFigures, nextExam, nextToDo } from '../server/stats.mjs'
import { sittingScore } from '../server/stars.mjs'

process.env.TZ = 'Europe/London'

const DAY = 86_400_000
const round = (kind, got, total, created) => ({ kind, got, total, created, results: '{}' })

test("a sitting is scored by the star model's rule: only full rounds with points, the first of them its cold score", () => {
  const rounds = [round('full', 0, 0, 1), round('full', 2, 4, 2), round('hints', 4, 4, 3), round('full', 3, 4, 4)]
  assert.deepEqual(sittingSummary({ ended: 10 }, rounds), { cold: 0.5, memory: false, best: 0.75 })
  assert.deepEqual(sittingSummary({ ended: 10 }, rounds.slice(1)), { cold: 0.5, memory: true, best: 0.75 })
})

test('a topic was last tested at its last round, of any kind; one never tested has no such time', () => {
  assert.equal(lastTested([round('full', 2, 4, 20), round('hints', 4, 4, 30), round('missed', 1, 2, 10)]), 30)
  assert.equal(lastTested([]), null)
})

test('the next exam is the soonest not over yet: past its length, or three hours with none, it gives way to the next', () => {
  process.env.TZ = 'Europe/London'
  const at = (d, h, m = 0) => new Date(2027, 0, d, h, m).getTime()
  const exams = [
    { id: 1, kind: 'exam', subjectId: 1, at: at(13, 9, 30), durationMin: 113 },
    { id: 2, kind: 'coursework', subjectId: 1, at: at(13, 12), durationMin: null },
    { id: 3, kind: 'exam', subjectId: 1, at: at(14, 14), durationMin: null },
    { id: 4, kind: 'exam', subjectId: 2, at: at(16, 0), durationMin: null }, // midnight: no time of day
  ]
  const next = now => { const e = nextExam(exams, now); return e && [e.id, e.days] }
  assert.deepEqual(next(at(12, 20)), [1, 1])
  assert.deepEqual(next(at(13, 11, 22)), [1, 0], 'while it is on')
  assert.deepEqual(next(at(13, 11, 23)), [3, 1], 'over')
  assert.deepEqual(next(at(14, 16, 59)), [3, 0])
  assert.deepEqual(next(at(14, 17)), [4, 2])
  assert.deepEqual(next(at(16, 23, 59)), [4, 0], 'one with no time of day lasts its day')
  assert.equal(next(at(17, 0)), null)
  // One that runs past midnight is still today's while it is on.
  assert.deepEqual([nextExam([{ id: 9, kind: 'exam', at: at(20, 23), durationMin: 120 }], at(21, 0, 30)).days], [0])
})

test("what to do after a sitting: an exam within two weeks puts its subject's stars first, else the star that needs attention most", () => {
  const now = new Date(2026, 11, 15, 18, 0).getTime()
  const star = (id, subjectId, stage, over = {}) => ({ id, subjectId, star: { stage, life: 0.5, lifeDays: 20, novaAt: null, ...over } })
  const ai = { id: 1, code: 'AI', examAt: new Date(2026, 11, 29, 9, 30).getTime() }
  const space = { id: 2, code: 'Space', examAt: null }
  const topics = [star(1, 1, 'shining'), star(2, 1, 'new'), star(3, 2, 'dying', { life: 0.01 }), star(4, 2, 'giant', { life: 0.3 }), star(5, 2, 'remnant', { novaAt: now - 9 * DAY }), star(6, 2, 'new')]
  const next = (items, subjects) => { const up = nextToDo(items, subjects, now); return up && [up.item.id, up.exam] }
  assert.deepEqual(next(topics, [ai, space]), [2, { code: 'AI', days: 14 }])
  assert.deepEqual(next(topics, [{ ...ai, examAt: ai.examAt + DAY }, space]), [3, null], 'fifteen days off')
  assert.deepEqual(next(topics.filter(t => t.id !== 2), [ai, space]), [3, null], 'nothing of its own left to do')
  assert.equal(next(topics.filter(t => ![2, 3, 4].includes(t.id)), [ai, space]), null, 'nothing needs attention')
})

test('most missed counts partly as half a miss', () => {
  const points = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  const rounds = [{ results: JSON.stringify({ a: 0, b: 0.5, c: 1 }) }, { results: JSON.stringify({ a: 0, b: 1 }) }]
  const out = mostMissed(points, rounds)
  assert.deepEqual(out.map(m => [m.point.id, m.missed, m.seen]), [['a', 2, 2], ['b', 0.5, 2]])
})

test("the week's time says whether Tidal counted it: all of this week's sittings, some or none", () => {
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
  assert.equal(inTidal(), null, 'nothing to say it of')
  // Only this week's sittings: one last week that Tidal didn't count changes nothing.
  assert.equal(inTidal(sitting('off', 8 * 24 * HOUR), sitting('counted', HOUR)), 'all')
})

test("a sitting still open, or finished with no time, says nothing of whether Tidal counted the week", () => {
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
  assert.equal(week(open('counting', HOUR)).inTidal, null, "the week's only sitting is still open")
  // The open sitting still counts as one of the week's sittings, as before.
  assert.equal(week(done('counted', 2 * HOUR), open('counting', HOUR)).sittings, 2)
})
