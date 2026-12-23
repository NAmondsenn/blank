// What the user writes is kept until it is safely saved: the note being written in New topic, a round left behind by a
// sitting that finished meanwhile, and a round whose save fails. The pure parts, and the sitting page's own state
// (useSitting) with a made-up server.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mount } from './testing/hooks.mjs'
import { keptNote, noteKey, readNote, store } from '../src/lib/kept.ts'
import { blankKeys, draftKey, keptRound, leftRound, percentOf, roundKey, withEdits, afterPartSend } from '../src/lib/sitting.ts'

const { useSitting } = await import('../src/pages/sitting/useSitting.ts')

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const NOW = new Date(2026, 11, 22, 11, 0).getTime()
const ME = 'a-1'
const PHOTO = '12-0123456789abcdef01234567.jpg'
const settled = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise(resolve => setTimeout(resolve, 0)) }

beforeEach(() => localStorage.clear())

// ---------- a note ----------

test('a note being written is kept for its account, subject and note, and signing out removes it', () => {
  const key = noteKey(ME, 3, null)
  assert.notEqual(key, noteKey(ME, 3, 8))
  assert.notEqual(key, noteKey('b-2', 3, null))
  const draft = { title: 'Heaps', text: '# Order\nThe root is the smallest.' }
  assert.deepEqual(readNote(keptNote(draft, null), null), draft)
  assert.deepEqual(blankKeys([key, 'theme']), [key])
})

test('a kept note is not offered when it is empty, unreadable, or an edit of a note that has been saved since', () => {
  assert.equal(readNote(keptNote({ title: ' ', text: '\n' }, null), null), null)
  for (const junk of [null, '', 'x', '[]', '{"title":1}']) assert.equal(readNote(junk, null), null, String(junk))
  const edit = keptNote({ title: 'Heaps', text: 'New words' }, 100)
  assert.deepEqual(readNote(edit, 100), { title: 'Heaps', text: 'New words' })
  assert.equal(readNote(edit, 200), null)
})

// ---------- a round left behind ----------

const round = (extra = {}) => ({ kind: 'full', ids: ['a', 'b'], mode: 'typed', phase: 'write', marks: {}, photo: null, looked: false, ...extra })
const leave = (id, topic, at, { n = 1, attempt = '', ...extra } = {}) => {
  store.set(roundKey(ME, id), keptRound(n, topic, round(extra), at))
  store.set(draftKey(ME, id, n), attempt)
}
const left = (topic = 7, openId = null) => leftRound(ME, topic, openId, new Set(['a', 'b']), NOW, store.get, store.keys())

test('the newest round with something in it is found again once its sitting has finished, with all that sitting kept', () => {
  leave(1, 7, NOW - 3 * DAY, { attempt: 'Older words' })
  leave(2, 7, NOW - 13 * HOUR, { n: 2, attempt: 'Twenty minutes of words' })
  store.set(draftKey(ME, 2, 1), '')
  leave(3, 8, NOW - HOUR, { attempt: "Another topic's" })
  store.set(roundKey('b-2', 4), keptRound(1, 7, round(), NOW))
  const found = left()
  assert.equal(found.round.attempt, 'Twenty minutes of words')
  assert.equal(found.round.round.phase, 'write')
  assert.equal(found.round.round.looked, true, 'round 2: marking round 1 showed the points')
  assert.deepEqual(found.keys.sort(), [roundKey(ME, 1), draftKey(ME, 1, 1), roundKey(ME, 2), draftKey(ME, 2, 1), draftKey(ME, 2, 2)].sort())
  // The topic's open sitting is carried on as it is, so its round isn't one left behind.
  assert.deepEqual([left(7, 2).round.attempt, left(7, 2).round.round.looked], ['Older words', false])
})

test('a round with nothing in it, still being read, or two weeks old is not brought back; marks or a photo are something', () => {
  leave(1, 7, NOW - HOUR, { attempt: '  ' })
  leave(2, 7, NOW - HOUR, { attempt: 'Words', phase: 'read' })
  leave(3, 7, NOW - 15 * DAY, { attempt: 'Words' })
  assert.equal(left().round, null)
  assert.equal(left().keys.length, 6, 'but what is kept of them is let go')
  leave(4, 7, NOW - HOUR, { mode: 'paper', phase: 'mark', marks: { a: 1 } })
  assert.deepEqual(left().round.round.marks, { a: 1 })
  localStorage.clear()
  leave(5, 7, NOW - HOUR, { mode: 'paper', photo: PHOTO })
  assert.equal(left().round.round.photo, PHOTO)
  // The server removes a photo nothing names a day on.
  leave(5, 7, NOW - 23 * HOUR, { mode: 'paper', photo: PHOTO })
  assert.equal(left().round, null)
})

// ---------- the sitting page ----------

const TOPIC = { topic: { id: 7, name: 'Heaps', points: [{ id: 'a', kind: 'text', heading: 'H', text: 'A' }, { id: 'b', kind: 'text', heading: 'H', text: 'B' }] }, star: { lastTested: NOW - 9 * DAY }, subject: { colour: '#fff' } }
const NEW = { ...TOPIC, star: { lastTested: null } }

/** The sitting page's state for sitting 5, on a topic tested before unless `data` says otherwise, against
 * `answer(path, body)`: a value to answer with, or { status, error }. */
function sitting(answer, { onGone = async () => {}, ...setup } = {}) {
  const sent = []
  globalThis.fetch = async (path, init) => {
    const body = init.body ? JSON.parse(init.body) : null
    sent.push({ path, body })
    const said = path.endsWith('/activity') ? { ok: true, tidal: 'off' } : await answer(path, body)
    if (said === 'offline') throw new TypeError('Failed to fetch')
    const status = said?.status ?? 200
    return { ok: status < 400, status, json: async () => said }
  }
  const page = mount(() => useSitting(
    { data: TOPIC, id: 5, tidal: 'off', resumed: null, target: null, account: ME, opened: true, carried: false, ...setup }, onGone))
  return { page, rounds: () => sent.filter(s => s.path.endsWith('/rounds')).map(s => s.body) }
}
const written = async page => {
  page.now.write('Everything I remember')
  await settled()
  page.now.markIt()
  await settled()
  page.now.setMarks({ a: 1, b: 0 })
  await settled()
}

test('a new topic is read first; one tested before starts on the blank page, from memory', async t => {
  const fresh = sitting(() => ({ n: 1, got: 1, total: 2 }), { data: NEW })
  t.after(() => fresh.page.unmount())
  assert.deepEqual([fresh.page.now.phase, fresh.page.now.fromMemory, fresh.page.now.canReadFirst], ['read', false, false])
  fresh.page.now.written()
  await settled()
  await written(fresh.page)
  await fresh.page.now.saveRound()
  await settled()
  const { page, rounds } = sitting(() => ({ n: 1, got: 1, total: 2 }))
  t.after(() => page.unmount())
  assert.deepEqual([page.now.phase, page.now.fromMemory, page.now.canReadFirst], ['write', true, true])
  await written(page)
  await page.now.saveRound()
  await settled()
  assert.deepEqual([...fresh.rounds(), ...rounds()].map(r => r.looked), [true, false])
  // After a round, the material first or not is chosen for each: neither is from memory any more.
  page.now.nextRound('full', true)
  await settled()
  assert.deepEqual([page.now.phase, page.now.fromMemory, page.now.canReadFirst], ['read', false, false])
  page.now.nextRound('full', false)
  await settled()
  assert.deepEqual([page.now.phase, page.now.fromMemory, page.now.canReadFirst], ['write', false, false])
})

test('a topic tested before can still be read first until something is written, and the round then says so, reload or not', async t => {
  const { page, rounds } = sitting(() => ({ n: 1, got: 1, total: 2 }))
  t.after(() => page.unmount())
  page.now.write('W')
  await settled()
  assert.equal(page.now.canReadFirst, false)
  page.now.write('')
  await settled()
  assert.equal(page.now.canReadFirst, true)
  page.now.readFirst()
  await settled()
  assert.deepEqual([page.now.phase, page.now.fromMemory], ['read', false])
  page.now.written()
  await settled()
  assert.deepEqual([page.now.phase, page.now.canReadFirst], ['write', false])
  page.unmount()
  // Reloaded on the blank page: the sitting is carried on, and its round is still one read first.
  const again = sitting(() => ({ n: 1, got: 1, total: 2 }), { resumed: { rounds: [], elapsed: 60 } })
  t.after(() => again.page.unmount())
  assert.deepEqual([again.page.now.phase, again.page.now.fromMemory, again.page.now.canReadFirst], ['write', false, false])
  await written(again.page)
  await again.page.now.saveRound()
  await settled()
  assert.deepEqual([...rounds(), ...again.rounds()].map(r => r.looked), [true])
})

test("a round saved again after its answer was lost carries the same number, so the server keeps it once", async t => {
  let lost = true
  const { page, rounds } = sitting(() => (lost ? 'offline' : { n: 1, got: 1, total: 2 }))
  t.after(() => page.unmount())
  await written(page)
  await page.now.saveRound()
  await settled()
  assert.match(page.now.saving.error, /can't be reached/)
  lost = false
  await page.now.saveRound()
  await settled()
  assert.equal(page.now.phase, 'result')
  assert.deepEqual(rounds().map(r => r.n), [1, 1])
  assert.equal(store.get(draftKey(ME, 5, 1)), null, 'saved, so let go of')
})

test('a round whose sitting has finished stays in the browser until it is safely in a new one', async t => {
  let reachable = false
  const moved = []
  const { page } = sitting(() => ({ status: 409, error: 'This sitting has already ended.' }), {
    onGone: async round => {
      if (!reachable) throw new Error('offline')
      moved.push(round)
    },
  })
  t.after(() => page.unmount())
  await written(page)
  await page.now.saveRound()
  await settled()
  assert.ok(page.now.saving.error)
  assert.equal(store.get(draftKey(ME, 5, 1)), 'Everything I remember')
  // Reloaded now, the topic finds it again.
  const found = leftRound(ME, 7, null, new Set(['a', 'b']), Date.now(), store.get, store.keys()).round
  assert.deepEqual([found.attempt, found.round.phase, found.round.marks], ['Everything I remember', 'mark', { a: 1, b: 0 }])
  reachable = true
  await page.now.saveRound()
  await settled()
  assert.deepEqual(moved.map(r => [r.attempt, r.looked]), [['Everything I remember', false]])
  assert.equal(store.get(draftKey(ME, 5, 1)), null)
})

test("a later round that starts a new sitting isn't from memory there: marking the one before it showed the points", async t => {
  const moved = []
  let finished = false
  const { page } = sitting(() => (finished ? { status: 409, error: 'This sitting has already ended.' } : { n: 1, got: 1, total: 2 }), { onGone: async round => { moved.push(round) } })
  t.after(() => page.unmount())
  await written(page)
  await page.now.saveRound()
  await settled()
  finished = true
  page.now.nextRound('full', false)
  await settled()
  await written(page)
  await page.now.saveRound()
  await settled()
  assert.deepEqual(moved.map(r => r.looked), [true])
})

test('a sitting that starts on a round left behind opens where it was, and can start afresh instead', async t => {
  store.set(draftKey(ME, 5, 1), 'Last night')
  store.set(roundKey(ME, 5), keptRound(1, 7, round({ phase: 'mark', marks: { a: 1 } }), Date.now()))
  const { page } = sitting(() => ({}), { carried: true })
  t.after(() => page.unmount())
  assert.deepEqual([page.now.phase, page.now.attempt, page.now.marks, page.now.carried], ['mark', 'Last night', { a: 1 }, true])
  page.now.startAfresh()
  await settled()
  assert.deepEqual([page.now.phase, page.now.attempt, page.now.marks, page.now.carried], ['write', '', {}, false])
})

// ---------- what a result says ----------

test('a score is shown rounded down, so it never reads as a target it missed', () => {
  assert.deepEqual([16 / 23, 0.7, 0.29, 1, 0.999, 0, 2 / 3].map(percentOf), [69, 70, 29, 100, 99, 0, 66])
})

test('changes to the cards stand from a result to the finished sitting, and a card already sent stays out', () => {
  const cards = [{ id: 'a', on: true, front: 'A', back: '1' }, { id: 'b', on: true, front: 'B', back: '2' }]
  const edits = afterPartSend({ b: { front: 'Better' } }, ['a', 'b'], 1)
  assert.deepEqual(withEdits(cards, edits), [{ id: 'a', on: false, front: 'A', back: '1' }, { id: 'b', on: true, front: 'Better', back: '2' }])
})
