// The page's addresses (src/lib/router.ts), run here with Node's type stripping like the other page helpers: a part
// of an address that can't be decoded (a stray % from a pasted link) matches nothing, so the page treats the address as
// one it doesn't know rather than falling over.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { match, query } from '../src/lib/router.ts'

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
