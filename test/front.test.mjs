// The front page for visitors (src/lib/front.ts): what a sign-in that came back says, the address without it, the
// admin's anonymous sky made ready for the map, the numbers beside it, and how a sample account is told apart. They run
// here with Node's type stripping, like test/sky.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { signinMessage, withoutSignin, previewSky, previewFigures, skySummary, isSample, waitingName } from '../src/lib/front.ts'

const counts = (over = {}) => ({ new: 0, shining: 0, cooling: 0, giant: 0, dying: 0, nova: 0, remnant: 0, ...over })
const empty = { stars: [], counts: counts(), healedThisWeek: 0, minutesThisWeek: 0, sittingsThisWeek: 0 }
const preview = {
  stars: [
    { x: 300, y: 200, stage: 'shining', fade: 0, colour: '#45e6cf', group: 1 },
    { x: 340, y: 260, stage: 'dying', fade: 0, colour: '#45e6cf', group: 1 },
    { x: 900, y: 500, stage: 'remnant', fade: 0.4, colour: '#b592ff', group: 2 },
    { x: 960, y: 540, stage: 'giant', fade: 0, colour: '#b592ff', group: 2 },
    { x: 1200, y: 700, stage: 'new', fade: 0, colour: '#45e6cf', group: 1 },
  ],
  counts: counts({ shining: 1, dying: 1, remnant: 1, giant: 1, new: 1 }),
  healedThisWeek: 2,
  minutesThisWeek: 130,
  sittingsThisWeek: 5,
}

// ---------- a sign-in that came back ----------

test('a sign-in that came back says what happened in a sentence', () => {
  assert.equal(signinMessage('?signin=failed'), "Signing in didn't finish. Try again.")
  assert.equal(signinMessage('?signin=failed&reason=busy'), 'Too many sign-in attempts. Try again in a few minutes.')
  assert.equal(signinMessage('?signin=unreachable'), "Tidal can't be reached right now.")
  assert.equal(signinMessage('?signin=failed&reason=unreachable'), "Tidal can't be reached right now.")
  assert.equal(signinMessage('?signin=failed&reason=anything'), "Signing in didn't finish. Try again.")
})

test('nothing to say without one, and never "not approved" (ruling R10)', () => {
  assert.equal(signinMessage(''), null)
  assert.equal(signinMessage('?subject=3'), null)
  assert.equal(signinMessage('?signin=declined'), null)
  assert.equal(signinMessage('?signin=cancelled'), null)
  assert.equal(signinMessage('?signin='), null)
})

test('the address loses the sign-in words and keeps the rest', () => {
  assert.equal(withoutSignin('/?signin=failed'), '/')
  assert.equal(withoutSignin('/?signin=failed&reason=busy'), '/')
  assert.equal(withoutSignin('/sky?subject=3&signin=unreachable'), '/sky?subject=3')
  assert.equal(withoutSignin('/?signin=failed#top'), '/#top')
  assert.equal(withoutSignin('/topics'), '/topics')
})

// ---------- the anonymous sky ----------

test('the anonymous sky becomes stars the map can draw, with no name anywhere', () => {
  const sky = previewSky(preview)
  assert.equal(sky.stars.length, 5)
  assert.deepEqual(sky.stars.map(s => s.id), [1, 2, 3, 4, 5])
  assert.ok(sky.stars.every(s => s.name === ''))
  assert.ok(sky.subjects.every(s => s.code === '' && s.name === ''))
  assert.deepEqual(sky.stars.map(s => [s.x, s.y]), preview.stars.map(s => [s.x, s.y]))
  assert.deepEqual(sky.stars.map(s => s.star.stage), ['shining', 'dying', 'remnant', 'giant', 'new'])
  assert.equal(sky.stars[2].star.fade, 0.4)
})

test("stars of one group share a constellation, so its lines join them, in the group's colour", () => {
  const sky = previewSky(preview)
  assert.equal(sky.subjects.length, 2)
  assert.deepEqual(sky.subjects.map(s => s.colour), ['#45e6cf', '#b592ff'])
  const teal = sky.subjects[0].id
  assert.deepEqual(sky.stars.filter(s => s.subjectId === teal).map(s => s.id), [1, 2, 5])
  assert.ok(sky.subjects.every(s => s.gone === false && s.examDate === null))
})

test('two groups in one colour, or two drawn plain, stay two constellations (ruling R28)', () => {
  const at = (x, group, colour) => ({ x, y: x, stage: 'shining', fade: 0, colour, group })
  for (const colour of ['#45e6cf', '#a3a8cf']) {
    const sky = previewSky({ ...preview, stars: [at(100, 1, colour), at(200, 2, colour), at(300, 1, colour), at(400, 2, colour)] })
    assert.equal(sky.subjects.length, 2, colour)
    assert.ok(sky.subjects.every(s => s.colour === colour && s.code === '' && s.name === ''))
    const [a, b] = sky.subjects.map(s => s.id)
    assert.notEqual(a, b)
    assert.deepEqual(sky.stars.map(s => s.subjectId), [a, b, a, b])
  }
})

test("each star's life is its stage's middle, so a red giant and a dying star are drawn their size", () => {
  const life = Object.fromEntries(previewSky(preview).stars.map(s => [s.star.stage, s.star.life]))
  assert.deepEqual(life, { shining: 0.875, dying: 0.125, remnant: 0, giant: 0.375, new: 0 })
  const star = previewSky(preview).stars[0].star
  assert.equal(star.lastTested, null)
  assert.equal(star.daysLeft, null)
  assert.equal(star.lastScore, null)
})

test('an empty sky is an empty map', () => {
  const sky = previewSky(empty)
  assert.deepEqual(sky.stars, [])
  assert.deepEqual(sky.subjects, [])
})

// ---------- the numbers ----------

test("the numbers: every stage in the star's order with its count, then this week", () => {
  const f = previewFigures(preview)
  assert.equal(f.total, 5)
  assert.deepEqual(f.stages.map(s => s.label), ['Not lit yet', 'Shining', 'Cooling', 'Red giant', 'Dying', 'Supernova', 'Remnant'])
  assert.deepEqual(f.stages.map(s => s.count), [1, 1, 0, 1, 1, 0, 1])
  assert.deepEqual(f.week, [
    { label: 'Revising this week', value: '2h 10m' },
    { label: 'Sittings this week', value: '5' },
    { label: 'Healed this week', value: '2' },
  ])
})

test('an empty sky has its numbers at zero, never blank', () => {
  const f = previewFigures(empty)
  assert.equal(f.total, 0)
  assert.ok(f.stages.every(s => s.count === 0))
  assert.deepEqual(f.week.map(w => w.value), ['0m', '0', '0'])
  assert.equal(previewFigures({ ...empty, minutesThisWeek: 45 }).week[0].value, '45m')
})

test('the sky in words for a screen reader', () => {
  assert.equal(skySummary(preview), 'A live sky of 5 stars: 1 bright, 2 in trouble, 1 lost, 1 not lit.')
  assert.equal(skySummary({ ...empty, counts: counts({ shining: 1 }) }), 'A live sky of 1 star: 1 bright.')
  assert.equal(skySummary(empty), 'A live sky with no stars yet.')
})

// ---------- sample accounts ----------

test('a sample account is told apart by its id', () => {
  const account = id => ({ id, username: 'sam', displayName: 'Sam', status: 'approved', role: 'user' })
  assert.equal(isSample(account('sample-12')), true)
  assert.equal(isSample(account('3f2a7c1e-0000-4000-8000-000000000001')), false)
  assert.equal(isSample(null), false)
})

test("the waiting card thanks him by his display name, trimmed, or by his username when it is blank (as Tidal's does)", () => {
  // Pages M6: Tidal trims the display name before falling back to the username.
  assert.equal(waitingName({ displayName: '  Nathaniel ', username: 'nat' }), 'Nathaniel')
  assert.equal(waitingName({ displayName: '   ', username: 'nat' }), 'nat')
  assert.equal(waitingName({ displayName: null, username: 'nat' }), 'nat')
})
