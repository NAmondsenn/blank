// The front page for visitors (src/lib/front.ts): what a sign-in that came back says, the address without it, the
// numbers beside the made-up sky, and how a sample account is told apart. They run here with Node's type stripping, like
// test/sky.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { signinMessage, withoutSignin, previewFigures, skySummary, isSample, waitingName } from '../src/lib/front.ts'

const counts = (over = {}) => ({ new: 0, shining: 0, cooling: 0, giant: 0, dying: 0, nova: 0, remnant: 0, ...over })
const empty = { subjects: [], stars: [], counts: counts(), healedThisWeek: 0, minutesThisWeek: 0, sittingsThisWeek: 0 }
// The made-up sky's numbers (its stars and subjects are drawn as the signed-in sky's are, so only the numbers are read here).
const preview = {
  subjects: [],
  stars: [],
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

// ---------- the numbers ----------

test("the numbers: every stage in the star's order with its count, then this week", () => {
  const f = previewFigures(preview)
  assert.equal(f.total, 5)
  assert.deepEqual(f.stages.map(s => s.label), ['Not lit yet', 'Shining', 'Cooling', 'Red giant', 'Dying', 'Supernova', 'Remnant'])
  // Each stage says what it means, in plain words (his look: the names alone said nothing).
  assert.deepEqual(f.stages.map(s => s.means), ['Never tested', 'Remembered', 'Starting to fade', 'Fading fast', 'Nearly forgotten', 'Forgotten', 'Forgotten a while ago'])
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

test('the sky in words for a screen reader, which says it is made up', () => {
  assert.equal(skySummary(preview), 'A made-up sky of 5 stars: 1 bright, 2 in trouble, 1 lost, 1 not lit.')
  assert.equal(skySummary({ ...empty, counts: counts({ shining: 1 }) }), 'A made-up sky of 1 star: 1 bright.')
  assert.equal(skySummary(empty), 'A made-up sky with no stars yet.')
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
