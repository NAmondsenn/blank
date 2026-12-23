// The star life cycle and sky placement: pure functions, no server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { starState, replay, heals, sittingEffect, sittingScore, lifeLine, STAGES } from '../server/stars.mjs'
import { placeStar, subjectSlot, sampleSlot, lowestFreeSlot } from '../server/sky.mjs'

const DAY = 86_400_000
const HOUR = 3_600_000
const T0 = Date.UTC(2026, 11, 1, 18)
const sitting = (ended, over = {}) => ({ ended, cold: 1, memory: true, best: 1, got: 4, total: 4, ...over })
const near = (actual, expected, eps = 1e-9) => assert.ok(Math.abs(actual - expected) < eps, `${actual} is not close to ${expected}`)

test('the stage names are the seven in the plan', () => {
  assert.equal(STAGES.join(' '), 'new shining cooling giant dying nova remnant')
})

test('a topic with no counting sitting is a star not lit yet', () => {
  const s = starState([], T0)
  assert.equal(s.stage, 'new')
  assert.equal(s.life, 0)
  assert.equal(s.daysLeft, null)
  assert.equal(s.lifeDays, null)
  assert.equal(s.novaAt, null)
  assert.equal(s.fade, 0)
  assert.equal(s.lastTested, null)
  assert.equal(s.lastScore, null)
  assert.equal(s.brightFor, null)
})

test('one full sitting: shining, then cooling, red giant, dying, supernova and a fading remnant', () => {
  const one = [sitting(T0)]
  let s = starState(one, T0)
  assert.equal(s.stage, 'shining')
  assert.equal(s.lifeDays, 8)
  assert.equal(s.daysLeft, 8)
  assert.equal(s.brightFor, 4)
  assert.equal(s.lastTested, T0)
  assert.equal(s.lastScore.got, 4)
  assert.equal(s.lastScore.total, 4)

  s = starState(one, T0 + 3 * DAY)
  assert.equal(s.stage, 'cooling')
  near(s.life, 0.625)
  assert.equal(starState(one, T0 + 5 * DAY).stage, 'giant')
  s = starState(one, T0 + 7 * DAY)
  assert.equal(s.stage, 'dying')
  assert.equal(s.daysLeft, 1)
  assert.equal(s.brightFor, 0)

  s = starState(one, T0 + 8.5 * DAY)
  assert.equal(s.stage, 'nova')
  assert.equal(s.novaAt, T0 + 8 * DAY)
  assert.equal(s.life, 0)
  assert.equal(s.daysLeft, null)
  assert.equal(s.fade, 0)
  s = starState(one, T0 + 11 * DAY)
  assert.equal(s.stage, 'remnant')
  near(s.fade, 1 / 21)
  assert.ok(Math.abs(s.fade - 0.0476) < 0.0001)
  assert.equal(starState(one, T0 + 60 * DAY).fade, 1)
})

test('how long a star lasts grows with a good first round, scaled by spacing, within 5 and 180 days', () => {
  // A good second sitting three days on: 8 * (1 + 1.2 * 3 / 4).
  near(starState([sitting(T0), sitting(T0 + 3 * DAY, { cold: 0.9 })], T0 + 3 * DAY).lifeDays, 15.2)
  // The same an hour on barely counts: 8 * (1 + 1.2 * (1 / 24) / 4) = 8.1.
  near(starState([sitting(T0), sitting(T0 + HOUR, { cold: 0.9 })], T0 + HOUR).lifeDays, 8.1)
  // A poor first round shrinks it, whatever the spacing.
  near(starState([sitting(T0), sitting(T0 + 3 * DAY, { cold: 0.3 })], T0 + 3 * DAY).lifeDays, 6)
  near(starState([sitting(T0), sitting(T0 + HOUR, { cold: 0.3 })], T0 + HOUR).lifeDays, 6)

  const poor = Array.from({ length: 30 }, (_, i) => sitting(T0 + i * DAY, { cold: 0.1 }))
  assert.equal(starState(poor, T0 + 30 * DAY).lifeDays, 5)
  const good = Array.from({ length: 30 }, (_, i) => sitting(T0 + i * 100 * DAY, { cold: 1 }))
  assert.equal(starState(good, T0 + 3000 * DAY).lifeDays, 180)
})

test('a first round after reading, or after a round with hints, lights the star but never makes it last longer', () => {
  const lasts = over => starState([sitting(T0), sitting(T0 + 8 * DAY, over)], T0 + 8 * DAY)
  near(lasts({ cold: 1 }).lifeDays, 17.6)
  const read = lasts({ cold: 1, memory: false })
  assert.deepEqual([read.stage, read.life, read.lifeDays], ['shining', 1, 8])
  for (const cold of [0.9, 0.7, 0.4]) assert.equal(lasts({ cold, memory: false }).lifeDays, 8, String(cold))
  // Little left even straight after reading: it still lasts less.
  near(lasts({ cold: 0.3, memory: false }).lifeDays, 6)
  // The first sitting ever, always read first, sets the 8 days all the same.
  assert.equal(starState([sitting(T0, { memory: false })], T0).lifeDays, 8)
})

test('life starts at the best full round; a sitting with no full round changes nothing', () => {
  assert.equal(starState([sitting(T0, { best: 0.6, cold: 0.6 })], T0).stage, 'cooling')
  const before = starState([sitting(T0)], T0 + 2 * DAY)
  const after = starState([sitting(T0), sitting(T0 + DAY, { cold: null, best: null, got: null, total: null })], T0 + 2 * DAY)
  for (const k of ['stage', 'life', 'lifeDays', 'daysLeft', 'lastTested', 'brightFor']) assert.equal(after[k], before[k], k)
})

test('a sitting that ended after the moment asked about is ignored', () => {
  const s = starState([sitting(T0), sitting(T0 + 5 * DAY, { cold: 0.5, best: 0.5 })], T0 + DAY)
  assert.equal(s.lastTested, T0)
  assert.equal(s.lifeDays, 8)
  near(s.life, 1 - 1 / 8)
})

test('replay gives the state at any moment, ignoring later sittings', () => {
  const two = [sitting(T0), sitting(T0 + 7 * DAY)]
  const s = replay(two, T0 + 6 * DAY)
  assert.equal(s.stage, 'dying') // exactly on the 25% edge: the band below, so it can't flip a moment later
  near(s.life, 0.25)
  assert.equal(replay(two, T0 + 5.9 * DAY).stage, 'giant')
  assert.equal(replay(two, T0 - DAY).stage, 'new')
  assert.equal(replay(two, T0 + 7 * DAY).stage, 'shining')
})

test('a sitting heals a star in trouble that it brings back to shining or cooling', () => {
  const first = sitting(T0)
  const late = sitting(T0 + 7 * DAY)
  const dying = replay([first], late.ended)
  const after = replay([first, late], late.ended)
  assert.equal(dying.stage, 'dying')
  assert.equal(after.stage, 'shining')
  assert.equal(heals(dying, after), true)

  const soon = sitting(T0 + DAY)
  assert.equal(heals(replay([first], soon.ended), replay([first, soon], soon.ended)), false)

  const effect = sittingEffect([first, late], late)
  assert.equal(effect.before.stage, 'dying')
  assert.equal(effect.after.stage, 'shining')
  assert.equal(effect.healed, true)
  assert.equal(effect.firstLight, false)
  const lit = sittingEffect([first], first)
  assert.equal(lit.before.stage, 'new')
  assert.equal(lit.firstLight, true)
  assert.equal(lit.healed, false)
})

test('a sitting scores its first full round as cold and its best full round as best; other rounds do not count', () => {
  const round = (kind, got, total, created) => ({ kind, got, total, created })
  let s = sittingScore({ ended: T0 }, [round('hints', 4, 4, 1), round('full', 1, 4, 2), round('missed', 3, 3, 3), round('full', 3, 4, 4), round('full', 2, 4, 5)])
  assert.equal(s.ended, T0)
  assert.equal(s.cold, 0.25)
  assert.equal(s.best, 0.75)
  assert.equal(s.got, 3)
  assert.equal(s.total, 4)
  s = sittingScore({ ended: T0 }, [round('hints', 4, 4, 1)])
  assert.equal(s.cold, null)
  // A sitting left open still counts, from its last round.
  s = sittingScore({ ended: null }, [round('full', 4, 4, T0 - HOUR), round('full', 4, 4, T0)])
  assert.equal(s.ended, T0)
  assert.equal(sittingScore({ ended: null }, []).ended, null)
})

test("a sitting's cold score is from memory only when that round came first of all, with nothing read before it", () => {
  const round = (kind, looked = 0) => ({ kind, looked, got: 2, total: 4, created: T0 })
  const memory = (...rounds) => sittingScore({ ended: T0 }, rounds).memory
  assert.equal(memory(round('full')), true)
  assert.equal(memory(round('full'), round('full', 1)), true, 'read before a later round')
  assert.equal(memory(round('full', 1)), false)
  assert.equal(memory(round('hints'), round('full')), false, 'the points were marked, so seen, before it')
  assert.equal(memory(round('hints')), false, 'no full round at all')
  assert.equal(memory(), false)
})

test('the life line has a point a day for 60 days and a jump at each sitting', () => {
  const now = T0 + 10.5 * DAY
  const line = lifeLine([sitting(T0), sitting(T0 + 7 * DAY)], now)
  assert.equal(line.length, 61 + 4)
  assert.equal(line[0].at, now - 60 * DAY)
  assert.equal(line[line.length - 1].at, now)
  for (let i = 1; i < line.length; i++) assert.ok(line[i].at >= line[i - 1].at)
  const at7 = line.filter(p => p.at === T0 + 7 * DAY)
  assert.equal(at7.length, 2)
  near(at7[0].life, 0.125)
  assert.equal(at7[1].life, 1)
  assert.equal(line.filter(p => p.at === T0)[0].life, 0)
})

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

test('placeStar keeps every star of a subject at least 130 from the others, however many it has', () => {
  const region = subjectSlot(0)
  const taken = []
  for (let i = 0; i < 80; i++) {
    const p = placeStar(region, taken, 1000 + i, { subjectId: 1 })
    for (const q of taken) assert.ok(dist(p, q) >= 130, `star ${i} is ${dist(p, q).toFixed(1)} from another`)
    taken.push({ ...p, subjectId: 1 })
  }
})

test("the sky has no edge: a subject hemmed in by another's stars grows past them, 240 clear", () => {
  // Another subject's stars every 60 px for 1000 px round the region: no room in it, or beside it.
  const region = subjectSlot(0)
  const other = []
  for (let x = region.cx - 1000; x <= region.cx + 1000; x += 60) {
    for (let y = region.cy - 1000; y <= region.cy + 1000; y += 60) other.push({ x, y, subjectId: 2 })
  }
  const p = placeStar(region, other, 7, { subjectId: 1 })
  for (const q of other) assert.ok(dist(p, q) >= 240, `${dist(p, q).toFixed(1)} from the other subject's star at ${q.x}, ${q.y}`)
  assert.ok(Number.isInteger(p.x) && Number.isInteger(p.y))
})

// Subjects in their slots, taking turns as lectures are added, the way a sky fills.
const fill = (subjects, batches) => {
  const regions = subjects.map(i => ({ subjectId: i + 1, ...subjectSlot(i) }))
  const taken = []
  let seed = 1000
  for (const [subjectId, n] of batches) {
    for (let k = 0; k < n; k++) taken.push({ ...placeStar(regions[subjectId - 1], taken, ++seed, { subjectId, regions }), subjectId })
  }
  return taken
}
const spacing = taken => {
  let inside = Infinity
  let between = Infinity
  let stray = 0
  for (const a of taken) {
    let own = Infinity
    for (const b of taken) {
      if (a === b) continue
      if (a.subjectId === b.subjectId) own = Math.min(own, dist(a, b))
      else between = Math.min(between, dist(a, b))
    }
    inside = Math.min(inside, own)
    if (own < Infinity) stray = Math.max(stray, own)
  }
  return { inside, between, stray }
}
const TURNS = [[2, 10], [1, 12], [3, 12], [4, 4], [2, 8], [1, 10], [3, 10], [4, 4], [2, 12], [1, 8], [3, 8], [4, 2]]

test('a hundred stars over four subjects make four constellations, each spaced out and well apart', () => {
  const taken = fill([0, 1, 2, 3], TURNS)
  assert.equal(taken.length, 100)
  const { inside, between, stray } = spacing(taken)
  assert.ok(between >= 240, `two subjects' stars ${between.toFixed(1)} apart`)
  assert.ok(inside >= 130, `two stars of one subject ${inside.toFixed(1)} apart`)
  assert.ok(stray <= 260, `a star ${stray.toFixed(1)} from the rest of its constellation`)
})

test('at 200 stars the constellations are as spaced out, apart and whole: the sky grows instead', () => {
  const taken = fill([0, 1, 2, 3], TURNS.map(([s, n]) => [s, n * 2]))
  assert.equal(taken.length, 200)
  const { inside, between, stray } = spacing(taken)
  assert.ok(between >= 240, `two subjects' stars ${between.toFixed(1)} apart`)
  assert.ok(inside >= 130, `two stars of one subject ${inside.toFixed(1)} apart`)
  assert.ok(stray <= 260, `a star ${stray.toFixed(1)} from the rest of its constellation`)
})

test('a subject with no stars yet keeps the middle of its region while its neighbours fill up', () => {
  const turns = []
  for (let round = 0; round < 6; round++) for (const s of [1, 2, 3]) turns.push([s, 5])
  const taken = fill([0, 1, 2, 3], turns)
  const empty = subjectSlot(3)
  for (const p of taken) assert.ok(dist(p, { x: empty.cx, y: empty.cy }) >= 0.75 * empty.r, `a neighbour's star at ${p.x}, ${p.y}`)
})

test('placeStar gives the same answer for the same seed and whole-number positions', () => {
  const taken = [{ x: 470, y: 560 }, { x: 600, y: 500 }]
  const a = placeStar(subjectSlot(0), taken, 42)
  const b = placeStar(subjectSlot(0), taken, 42)
  assert.equal(a.x, b.x)
  assert.equal(a.y, b.y)
  assert.ok(Number.isInteger(a.x) && Number.isInteger(a.y))
  const { cx, cy, r } = subjectSlot(0)
  assert.ok(dist(a, { x: cx, y: cy }) <= r)
})

test('subject slots: a grid wider than tall that grows ring by ring, two by two for four, and the lowest free one is taken', () => {
  assert.deepEqual([0, 1, 2, 3].map(subjectSlot), [
    { cx: 700, cy: 600, r: 450 }, { cx: 2000, cy: 600, r: 450 }, { cx: 700, cy: 1700, r: 450 }, { cx: 2000, cy: 1700, r: 450 },
  ])
  // Six make three by two.
  assert.deepEqual([4, 5].map(subjectSlot), [{ cx: 3300, cy: 600, r: 450 }, { cx: 3300, cy: 1700, r: 450 }])
  const seen = new Set()
  for (let i = 0; i < 100; i++) seen.add(`${subjectSlot(i).cx},${subjectSlot(i).cy}`)
  assert.equal(seen.size, 100)
  assert.equal(lowestFreeSlot(new Set()), 0)
  assert.equal(lowestFreeSlot(new Set([0, 1, 3])), 2)
})

test("the sample's three regions are on the plane its stars were laid out on", () => {
  assert.deepEqual([0, 1, 2].map(sampleSlot), [{ cx: 470, cy: 560, r: 330 }, { cx: 1180, cy: 300, r: 280 }, { cx: 1180, cy: 740, r: 280 }])
})
