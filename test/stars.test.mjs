// The star life cycle and sky placement: pure functions, no server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { starState, replay, heals, sittingEffect, sittingScore, lifeLine, STAGES } from '../server/stars.mjs'
import { placeStar, subjectSlot, lowestFreeSlot, PLANE, SCAN_UNTIL } from '../server/sky.mjs'

const DAY = 86_400_000
const HOUR = 3_600_000
const T0 = Date.UTC(2026, 11, 1, 18)
const sitting = (ended, over = {}) => ({ ended, cold: 1, best: 1, got: 4, total: 4, ...over })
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
const insidePlane = p => p.x >= PLANE.margin && p.x <= PLANE.width - PLANE.margin && p.y >= PLANE.margin && p.y <= PLANE.height - PLANE.margin

test('placeStar keeps 90 apart while there is room and never stacks stars, even in a full region', () => {
  const region = subjectSlot(0)
  const taken = []
  for (let i = 0; i < 12; i++) {
    const p = placeStar(region, taken, 1000 + i)
    for (const q of taken) assert.ok(dist(p, q) >= 90, `star ${i} is ${dist(p, q).toFixed(1)} from another`)
    assert.ok(insidePlane(p))
    taken.push(p)
  }
  for (const slot of [1, 8]) {
    const full = []
    for (let i = 0; i < 60; i++) {
      const p = placeStar(subjectSlot(slot), full, i + 1)
      assert.ok(insidePlane(p), `star ${i} is outside the plane: ${p.x}, ${p.y}`)
      for (const q of full) assert.ok(dist(p, q) >= 40, `slot ${slot}, star ${i} is ${dist(p, q).toFixed(1)} from another`)
      full.push(p)
    }
  }
})

test("a crowded subject's new star takes its best place near its region instead of scanning the whole plane", () => {
  const region = subjectSlot(8)
  const centre = { x: region.cx, y: region.cy }
  // Stars every 30 px over the region and well past its widest try: nowhere near it is 40 from them all.
  const taken = []
  for (let x = region.cx - 250; x <= region.cx + 250; x += 30) for (let y = region.cy - 250; y <= region.cy + 250; y += 30) taken.push({ x, y })
  const scanned = placeStar(region, taken, 7)
  assert.ok(dist(scanned, centre) > region.r * 1.75, 'with room on the plane, the scan finds it away from the region')
  const crowded = placeStar(region, taken, 7, { inSubject: SCAN_UNTIL })
  assert.ok(dist(crowded, centre) <= region.r * 1.15 ** 4 + 1, 'past the subject\'s cap, the best place in its widest region')
  assert.ok(insidePlane(crowded))
  assert.deepEqual(placeStar(region, taken, 7, { inSubject: SCAN_UNTIL - 1 }), scanned, 'under the cap, the scan as before')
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

test('subject slots: the mockup three first, then smaller ones, all inside the plane, and the lowest free one is taken', () => {
  assert.deepEqual(subjectSlot(0), { cx: 470, cy: 560, r: 330 })
  assert.deepEqual(subjectSlot(1), { cx: 1180, cy: 300, r: 280 })
  assert.deepEqual(subjectSlot(2), { cx: 1180, cy: 740, r: 280 })
  const seen = new Set()
  for (let i = 0; i < 40; i++) {
    const s = subjectSlot(i)
    assert.ok(s.cx > 0 && s.cx < PLANE.width && s.cy > 0 && s.cy < PLANE.height, `slot ${i} centre is off the plane`)
    if (i >= 3) assert.ok(s.r < 280, `slot ${i} is not smaller`)
    seen.add(`${s.cx},${s.cy}`)
  }
  assert.equal(seen.size, 40)
  assert.equal(lowestFreeSlot(new Set()), 0)
  assert.equal(lowestFreeSlot(new Set([0, 1, 3])), 2)
})
