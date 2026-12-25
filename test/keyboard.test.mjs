// The on-screen keyboard (src/lib/keyboard.ts): whether it is up, and the part of the page still on screen where the
// browser lays it over the page. Runs here with Node's type stripping, like test/press.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keyboardWatch } from '../src/lib/keyboard.ts'

// A phone held upright in a browser that makes the page shorter while the keyboard is up: 734 px without it, 430 with it.
const phone = { width: 384, height: 734, seen: 734, top: 0, scale: 1, screen: { long: 832, short: 384, landscape: false }, touch: true, typing: false }
const typing = { ...phone, height: 430, seen: 430, typing: true }

test('the keyboard is up while a field has the focus and the page is much shorter than it was', () => {
  const watch = keyboardWatch()
  assert.deepEqual(watch(phone), { up: false, room: null })
  assert.equal(watch({ ...phone, typing: true }).up, false, 'the field has the focus, the keyboard is still to come')
  assert.deepEqual(watch(typing), { up: true, room: null }, 'the page fits above it by itself')
  assert.equal(watch({ ...phone, typing: true }).up, false, 'put away, with the field still in focus')
  assert.equal(watch(typing).up, true, 'and up again')
})

test("the browser's own bar coming or going is not the keyboard", () => {
  const watch = keyboardWatch()
  watch({ ...phone, height: 790, seen: 790 })
  assert.equal(watch({ ...phone, typing: true }).up, false)
})

test('a short page is not the keyboard with no field in focus, nor with a mouse', () => {
  const watch = keyboardWatch()
  watch(phone)
  assert.equal(watch({ ...typing, typing: false }).up, false)
  const laptop = keyboardWatch()
  laptop({ ...phone, touch: false })
  assert.equal(laptop({ ...typing, touch: false }).up, false, 'a window made shorter while typing')
})

test('where the keyboard lies over the page, the part still on screen is given, wherever the browser has moved it', () => {
  const watch = keyboardWatch()
  watch(phone)
  const over = { ...phone, seen: 430, typing: true }
  assert.deepEqual(watch(over), { up: true, room: { top: 0, height: 430 } })
  assert.deepEqual(watch({ ...over, top: 221 }), { up: true, room: { top: 221, height: 430 } })
  assert.deepEqual(watch({ ...phone, typing: true, top: 221 }), { up: false, room: null }, 'a place left over from the keyboard counts for nothing once it is away')
})

test('a page made larger with two fingers is not the keyboard, and the layout stays as it is', () => {
  const watch = keyboardWatch()
  watch(phone)
  assert.deepEqual(watch({ ...phone, seen: 367, scale: 2, top: 100, typing: true }), { up: false, room: null })
  assert.deepEqual(watch({ ...phone, seen: 215, scale: 2, top: 100, typing: true }), { up: true, room: null })
})

test('turned round with the keyboard up, it is still up', () => {
  const watch = keyboardWatch()
  watch(phone)
  watch(typing)
  const round = { ...typing, width: 780, height: 140, seen: 140, screen: { ...phone.screen, landscape: true } }
  assert.equal(watch(round).up, true)
  assert.equal(watch({ ...round, height: 300, seen: 300 }).up, false, 'put away')
  assert.equal(watch(typing).up, true, 'and upright again')
})
