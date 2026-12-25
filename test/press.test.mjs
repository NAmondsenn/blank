// The second press of a double click or a double tap (src/lib/press.ts): a sitting's steps have their buttons in the same
// place, so "Mark it" pressed twice must not press "Score this round" too. Runs here with Node's type stripping, like
// test/tonight.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pressGuard } from '../src/lib/press.ts'

// "Mark it" and "Score this round", as a laptop has them.
const button = { x: 1210, y: 763 }

test('pressed twice, a button that changes the step presses nothing on the next one', () => {
  const lets = pressGuard()
  assert.equal(lets({ at: 1000, ...button }, 'write'), true)
  assert.equal(lets({ at: 1130, ...button }, 'mark'), false)
  assert.equal(lets({ at: 1260, ...button }, 'mark'), false, 'nor does a third press')
})

test('a finger drifts between two taps, and a slow double click takes up to half a second', () => {
  const lets = pressGuard()
  lets({ at: 1000, x: 289, y: 623 }, 'write')
  assert.equal(lets({ at: 1480, x: 301, y: 611 }, 'mark'), false)
})

test('the next step takes a press once the double press is over, and one somewhere else at once', () => {
  const lets = pressGuard()
  lets({ at: 1000, ...button }, 'write')
  lets({ at: 1130, ...button }, 'mark')
  assert.equal(lets({ at: 1500, ...button }, 'mark'), true)

  const other = pressGuard()
  other({ at: 1000, ...button }, 'write')
  assert.equal(other({ at: 1200, x: 700, y: 330 }, 'mark'), true)
})

test('two quick presses on the same step both count: a point lit and dimmed, points removed one after another', () => {
  const lets = pressGuard()
  assert.equal(lets({ at: 1000, x: 700, y: 330 }, 'mark'), true)
  assert.equal(lets({ at: 1130, x: 700, y: 330 }, 'mark'), true)
  assert.equal(lets({ at: 1260, x: 700, y: 330 }, 'mark'), true)
})

test('a key pressed twice is no double click: it has no place on the screen, so it counts on the next step too', () => {
  const lets = pressGuard()
  const key = { x: 0, y: 0, key: true }
  assert.equal(lets({ at: 1000, ...key }, 'write'), true)
  assert.equal(lets({ at: 1130, ...key }, 'mark'), true)
})
