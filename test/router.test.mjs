// The page's addresses (src/lib/router.ts), run here with Node's type stripping like the other page helpers: a part
// of an address that can't be decoded (a stray % from a pasted link) matches nothing, so the page treats the address as
// one it doesn't know rather than falling over.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { match, query, arrivalState, cameInApp } from '../src/lib/router.ts'

test('an address matches its pattern, with each part decoded', () => {
  assert.deepEqual(match('/topic/12', '/topic/:id'), { id: '12' })
  assert.deepEqual(match('/sit/7?read=0', '/sit/:topic'), { topic: '7' })
  assert.deepEqual(match('/topic/a%20b', '/topic/:id'), { id: 'a b' })
  assert.equal(match('/topic/12/more', '/topic/:id'), null)
  assert.equal(match('/topics', '/topic/:id'), null)
})

test('a part that cannot be decoded matches nothing, and never throws', () => {
  for (const address of ['/topic/%E0', '/topic/%E0%A4%A', '/sit/%', '/topic/%zz']) {
    assert.equal(match(address, '/topic/:id'), null, address)
    assert.equal(match(address, '/sit/:topic'), null, address)
  }
  assert.equal(query('/sky?subject=%E0&star=3').get('star'), '3')
})

test("the app's own way to a sitting leaves a one-time mark in its history entry, and no other address does (ruling R39)", () => {
  assert.deepEqual(arrivalState('/sit/7'), { 'blank:arrived': true })
  assert.deepEqual(arrivalState('/sit/7?target=80'), { 'blank:arrived': true })
  for (const to of ['/topic/7', '/sky?subject=1&star=7', '/', '/sit/7/more', '/sit/%']) assert.equal(arrivalState(to), null, to)
  assert.equal(cameInApp(arrivalState('/sit/7')), true)
  // A reload, a restored tab or Back finds the entry's state as the page left it: taken, or never there.
  for (const state of [null, undefined, {}, { 'blank:arrived': 'yes' }, 'blank:arrived', 1, []]) assert.equal(cameInApp(state), false, String(state))
})
