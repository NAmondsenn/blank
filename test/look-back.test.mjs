// Looking back at a past sitting: its words and its points by how they were marked (src/lib/look-back.ts), what the server
// reads of its rounds (sky-data.mjs roundsWritten), and GET /api/sittings/:id on the real server.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { byMark, goneText, lookBackWords, roundWords, wrote } from '../src/lib/look-back.ts'
import { roundsWritten } from '../server/sky-data.mjs'
import { startFakeTidal } from './testing/fake-tidal.mjs'
import { startBlank, signInAs, sampleSignIn, api } from './testing/rig.mjs'
import './testing/warnings.mjs'

process.env.TZ = 'Europe/London'
const { openDb } = await import('../server/db.mjs')

/* ---------- its words ---------- */

const round = (n, kind, got, total, over = {}) => ({ n, kind, mode: 'typed', got, total, attempt: 'What I wrote', photo: null, results: {}, ...over })
const sitting = (over = {}) => ({ id: 1, started: new Date(2026, 11, 15, 18, 5).getTime(), seconds: 2880, target: null, cold: 0.75, memory: true, best: 1, rounds: [], ...over })
const facts = over => lookBackWords(sitting(over)).facts

test('a past sitting is headed by its day and time, with the numbers its row has under them', () => {
  const rounds = [round(1, 'full', 3, 4), round(2, 'missed', 1, 1), round(3, 'full', 4, 4)]
  assert.deepEqual(lookBackWords(sitting({ rounds })), { when: 'Tue 15 Dec, 18:05', facts: 'From memory 3 of 4 · Best 4 of 4 · 3 rounds · 48m' })
  assert.equal(facts({ rounds, memory: false }), 'Read first · Best 4 of 4 · 3 rounds · 48m')
  assert.equal(facts({ rounds: rounds.slice(0, 2) }), 'From memory 3 of 4 · 2 rounds · 48m', 'one full round from memory: its score is said once')
  assert.equal(facts({ rounds: rounds.slice(0, 1), memory: false }), 'Read first · Best 3 of 4 · 1 round · 48m')
})

test('a past sitting with no full round says so, as its row does', () => {
  const none = { cold: null, memory: false, best: null }
  assert.equal(facts({ ...none, rounds: [round(1, 'hints', 3, 4)] }), 'Hint rounds only · 1 round · 48m')
  assert.equal(facts({ ...none, rounds: [round(1, 'hints', 3, 4), round(2, 'missed', 1, 1)] }), 'No full round · 2 rounds · 48m')
})

test("a round goes by its number, with its score, and what kind it was is said when it wasn't a plain one", () => {
  assert.deepEqual(roundWords(round(1, 'full', 3, 8)), { name: 'Round 1', short: '3/8', score: '3 of 8 points', spoken: '3 of 8 points', note: '' })
  // Never "Missed 2½/5", which reads as that many missed.
  assert.deepEqual(roundWords(round(2, 'missed', 2.5, 5)), { name: 'Round 2', short: '2½/5', score: '2½ of 5 points', spoken: '2 and a half of 5 points', note: 'Only the points you had missed.' })
  assert.deepEqual(roundWords(round(3, 'hints', 1, 1)), { name: 'Round 3', short: '1/1', score: '1 of 1 point', spoken: '1 of 1 point', note: 'With the headings in front of you.' })
})

test('what was written: the words, the photo of the page, both, or a line saying why there is neither', () => {
  const photo = `7-${'a'.repeat(24)}.jpg`
  assert.deepEqual(wrote(round(1, 'full', 3, 4, { attempt: ' \n\n  One\n\n  two \n' })), { text: '  One\n\n  two', photo: null, none: '' }, 'as it was laid out, without the empty lines round it')
  assert.deepEqual(wrote(round(1, 'full', 3, 4, { mode: 'paper', attempt: '', photo })), { text: '', photo: `/api/files/${photo}`, none: '' })
  assert.deepEqual(wrote(round(1, 'full', 3, 4, { mode: 'paper', attempt: 'Begun here', photo })), { text: 'Begun here', photo: `/api/files/${photo}`, none: '' })
  assert.deepEqual(wrote(round(1, 'full', 3, 4, { mode: 'paper', attempt: '' })), { text: '', photo: null, none: 'On paper, with no photo of the page.' })
  assert.deepEqual(wrote(round(1, 'full', 0, 4, { attempt: ' \n ' })), { text: '', photo: null, none: 'Nothing was written.' })
  assert.deepEqual(wrote(round(1, 'full', 3, 4, { attempt: null })), { text: '', photo: null, none: 'Too much was written in this sitting to show it all here.' })
})

test("a round's points by how they were marked: the missed first, then partly, then got, each in the topic's order", () => {
  const point = (id, kind = 'text') => ({ id, kind, text: id.toUpperCase(), heading: 'H' })
  const points = [point('a'), point('b'), point('c', 'whole'), point('d'), point('e'), point('constructor')]
  const { groups, gone } = byMark(points, { d: 0, a: 1, b: 0, c: 0.5, e: 1 })
  assert.deepEqual(groups.map(g => [g.title, g.mark, g.points.map(p => p.id)]), [['Missed', 0, ['b', 'd']], ['Partly', 0.5, ['c']], ['Got it', 1, ['a', 'e']]])
  assert.equal(gone, 0)
  assert.deepEqual(byMark(points, { a: 1, b: 1 }).groups.map(g => g.title), ['Got it'], 'nothing missed, no heading for it')
})

test('points tidied away since are counted, and said in a line', () => {
  const points = [{ id: 'a', kind: 'text', text: 'A', heading: '' }]
  const marked = byMark(points, { a: 1, b: 0, c: 1 })
  assert.deepEqual([marked.groups.length, marked.gone], [1, 2])
  assert.deepEqual([goneText(0), goneText(1), goneText(2)], ['', '1 point has been tidied away since.', '2 points have been tidied away since.'])
})

/* ---------- what the server reads ---------- */

test("a sitting's writing is read for its own account only, up to a size in all, the first rounds first", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blank-look-back-'))
  const db = openDb(dir)
  t.after(() => {
    db.raw.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const insert = (sql, ...params) => Number(db.run(sql, ...params).lastInsertRowid)
  const [mine, theirs] = ['a', 'b'].map(name => insert('insert into accounts (username, display_name, created) values (?, ?, 1)', name, name))
  const subject = insert(`insert into subjects (account_id, code, name, colour) values (?, 'History', '', '#45e6cf')`, mine)
  const topic = insert(`insert into topics (account_id, subject_id, source_kind, name, selection, points, created, updated)
    values (?, ?, 'note', 'D-Day', 'null', '[{"id":"a","text":"x"}]', 1, 1)`, mine, subject)
  const id = insert('insert into sittings (account_id, topic_id, started, ended) values (?, ?, 1, 2)', mine, topic)
  // Put in out of order: they are read by their number. An é is two bytes.
  for (const [n, attempt] of [[3, 'x'], [1, 'é'.repeat(40)], [4, ''], [2, 'y'.repeat(30)]]) {
    insert(`insert into rounds (sitting_id, n, kind, mode, attempt, results, got, total, created) values (?, ?, 'full', 'typed', ?, '{"a":0.5}', 0.5, 1, ?)`, id, n, attempt, n)
  }
  const lengths = most => roundsWritten(db, mine, id, most).map(r => r.attempt?.length ?? null)
  assert.deepEqual(lengths(), [40, 30, 1, 0])
  assert.deepEqual(lengths(111), [40, 30, 1, 0], 'exactly the size')
  assert.deepEqual(lengths(110), [40, 30, null, 0], 'a round with nothing written still says so')
  assert.deepEqual(lengths(109), [40, null, null, 0], 'past the size, nothing after it either')
  assert.deepEqual(roundsWritten(db, mine, id).map(r => [r.n, r.results]), [1, 2, 3, 4].map(n => [n, { a: 0.5 }]))
  assert.deepEqual(roundsWritten(db, theirs, id), [])
})

/* ---------- the route, on the real server ---------- */

let tidal
let blank
let cookie
before(async () => {
  tidal = await startFakeTidal()
  blank = await startBlank({ BLANK_PREVIEW: '1' }, { tidal })
  cookie = await sampleSignIn(blank)
})
after(async () => {
  await blank?.stop()
  await tidal?.close()
})

const get = (path, as = cookie) => api(blank, as, 'GET', path)
const post = (path, body) => api(blank, cookie, 'POST', path, body)
const topicNamed = async name => (await get(`/topics/${(await get('/sky')).json.stars.find(s => s.name === name).id}`)).json.topic
async function photoOfAPage() {
  const res = await fetch(`${blank.base}/api/uploads?kind=photo`, {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'image/jpeg' }, body: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('a page')]),
  })
  return (await res.json()).file
}

test('a past sitting is read back whole: what was written in each round or the photo of the page, its marks, and the points as they are now', async () => {
  const topic = await topicNamed('Stalingrad')
  const [first, second, ...rest] = topic.points
  const id = (await post('/sittings', { topicId: topic.id })).json.id
  const marks = Object.fromEntries(topic.points.map(p => [p.id, p === first || p === second ? 0 : 1]))
  const written = 'The Red Army went round them.\n  \n- Paulus <b>gave up</b> in February 1943'
  assert.equal((await post(`/sittings/${id}/rounds`, { kind: 'full', mode: 'typed', attempt: written, results: marks })).status, 201)
  const photo = await photoOfAPage()
  assert.equal((await post(`/sittings/${id}/rounds`, { kind: 'missed', mode: 'paper', photo, results: { [first.id]: 1, [second.id]: 0 } })).status, 201)
  await post(`/sittings/${id}/end`, { seconds: 754 })

  const read = await get(`/sittings/${id}`)
  assert.equal(read.status, 200)
  const { sitting, topic: of, subject } = read.json
  assert.deepEqual([sitting.id, sitting.seconds, sitting.memory, sitting.cold, sitting.best], [id, 754, true, rest.length / topic.points.length, rest.length / topic.points.length])
  assert.deepEqual(sitting.rounds, [
    { n: 1, kind: 'full', mode: 'typed', got: rest.length, total: topic.points.length, attempt: written, photo: null, results: marks },
    { n: 2, kind: 'missed', mode: 'paper', got: 1, total: 2, attempt: '', photo, results: { [first.id]: 1, [second.id]: 0 } },
  ])
  assert.deepEqual(of, { id: topic.id, name: 'Stalingrad', points: topic.points })
  assert.equal(subject.code, 'World War II')
  // Its row on the topic's page has the same numbers, and never the writing.
  const row = (await topicNamed('Stalingrad')).sittings[0]
  assert.deepEqual([row.id, row.started, row.seconds, row.memory, row.best], [id, sitting.started, 754, true, sitting.best])
  assert.equal(JSON.stringify(row).includes('Paulus'), false)

  // Tidied since: the points are the topic's now, and the marks still name the one taken away.
  assert.equal((await api(blank, cookie, 'PUT', `/topics/${topic.id}`, { points: [{ ...second, text: 'Said better' }, ...rest] })).status, 200)
  const after = (await get(`/sittings/${id}`)).json
  assert.deepEqual(after.topic.points.map(p => p.id), [second.id, ...rest.map(p => p.id)])
  assert.equal(after.topic.points[0].text, 'Said better')
  assert.equal(after.sitting.rounds[0].results[first.id], 0)
})

test("a sitting that can't be looked back at is a 404: another account's, one with no round kept, one deleted with its topic, and a signed-out visitor is asked to sign in", async () => {
  const topic = await topicNamed('Barbarossa')
  const kept = topic.sittings[0].id
  assert.equal((await get(`/sittings/${kept}`)).status, 200)
  const other = await signInAs(blank, tidal, tidal.addAccount({ username: 'other' }).id)
  const notFound = [404, { error: 'Not found.' }]
  const answer = async (id, as) => {
    const { status, json } = await get(`/sittings/${id}`, as)
    return [status, json]
  }
  assert.deepEqual(await answer(kept, other), notFound)
  assert.equal((await answer(kept, ''))[0], 401)
  const empty = (await post('/sittings', { topicId: topic.id })).json.id
  await post(`/sittings/${empty}/end`, { seconds: 5 })
  assert.deepEqual(await answer(empty), notFound)
  assert.equal((await api(blank, cookie, 'DELETE', `/topics/${topic.id}`)).status, 200)
  assert.deepEqual(await answer(kept), notFound)
  assert.equal((await answer('nothing'))[0], 400)
})

test('a sitting left open for too long, not finished yet by the hourly sweep, shows the time its clock had, on its row and looked back at', async () => {
  const topic = await topicNamed('The war begins')
  const id = (await post('/sittings', { topicId: topic.id })).json.id
  await post(`/sittings/${id}/rounds`, { kind: 'full', mode: 'typed', attempt: 'x', results: Object.fromEntries(topic.points.map(p => [p.id, 1])), seconds: 1500 })
  const long = 13 * 3_600_000
  const db = await blank.db()
  db.prepare('update sittings set started = started - ?, active_at = active_at - ? where id = ?').run(long, long, id)
  db.prepare('update rounds set created = created - ? where sitting_id = ?').run(long, id)
  const page = (await get(`/topics/${topic.id}`)).json
  assert.equal(page.open, null)
  assert.equal(page.topic.sittings.find(s => s.id === id).seconds, 1500)
  assert.equal((await get(`/sittings/${id}`)).json.sitting.seconds, 1500)
})
