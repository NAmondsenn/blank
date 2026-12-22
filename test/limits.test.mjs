// What one account may ask of the server at once: anyone can open a sample account, and one process answers everyone. The
// real server, with samples and an account signed in through the fake Tidal.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { startFakeTidal } from './testing/fake-tidal.mjs'
import { startBlank, signInAs, sampleSignIn, api, visitor } from './testing/rig.mjs'
import './testing/warnings.mjs'

let tidal
let blank
before(async () => {
  tidal = await startFakeTidal()
  blank = await startBlank({ BLANK_PREVIEW: '1' }, { tidal })
})
after(async () => {
  await blank?.stop()
  await tidal?.close()
})

const BUSY = { error: 'That is a lot at once. Try again in a moment.' }
const subjectOf = async cookie => (await api(blank, cookie, 'GET', '/home')).json.subjects[0].id

/** A POST whose body is never finished: { answered (its status, once there is one), end() }. */
function unfinished(cookie) {
  const req = http.request(`${blank.base}/api/sources`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie } })
  const answered = new Promise(resolve => {
    req.on('response', res => { res.resume(); resolve(res.statusCode) })
    req.on('error', () => resolve(null))
  })
  req.write('{"title":"')
  return { answered, end: () => req.destroy() }
}
const settled = async () => { await new Promise(resolve => setTimeout(resolve, 150)) }

test("a subject's key facts are sent with short headings, and no more of them than New topic needs to say there are too many", async () => {
  const cookie = await sampleSignIn(blank)
  const subjectId = await subjectOf(cookie)
  const blocks = [{ type: 'heading', level: 1, text: 'h'.repeat(4000) }, ...Array.from({ length: 1999 }, () => ({ type: 'bullet', depth: 0, text: 'x', keyFact: true }))]
  for (const title of ['A', 'B']) assert.equal((await api(blank, cookie, 'POST', '/sources', { subjectId, kind: 'note', title, content: { blocks } })).status, 201)
  const reply = await api(blank, cookie, 'GET', `/keyfacts/${subjectId}`)
  assert.equal(reply.status, 200)
  assert.equal(reply.json.facts.length, 2001)
  assert.ok(reply.json.facts.every(f => f.heading.length <= 300))
  assert.ok(reply.text.length < 1_000_000, `${reply.text.length} characters`)
})

test('a sample has 6 requests answered at once and no more, and a place is free again once its request is over', async () => {
  const cookie = await sampleSignIn(blank)
  const other = await sampleSignIn(blank)
  const held = Array.from({ length: 6 }, () => unfinished(cookie))
  await settled()
  const refused = await api(blank, cookie, 'GET', '/home')
  assert.deepEqual([refused.status, refused.json], [429, BUSY])
  assert.equal((await api(blank, other, 'GET', '/home')).status, 200, 'another sample has its own')
  held[0].end()
  await settled()
  assert.equal((await api(blank, cookie, 'GET', '/home')).status, 200)
  held.forEach(h => h.end())
  await settled()
})

test('all the samples together have 24, and an account signed in through Tidal is not held up by them', async () => {
  const samples = []
  for (let i = 0; i < 5; i++) samples.push(await sampleSignIn(blank))
  const mine = await signInAs(blank, tidal, tidal.addAccount({ username: 'busy' }).id)
  const held = samples.slice(0, 4).flatMap(cookie => Array.from({ length: 6 }, () => unfinished(cookie)))
  await settled()
  const refused = await api(blank, samples[4], 'GET', '/home')
  assert.deepEqual([refused.status, refused.json], [429, BUSY])
  assert.equal((await api(blank, mine, 'GET', '/home')).status, 200)
  const own = Array.from({ length: 16 }, () => unfinished(mine))
  await settled()
  assert.equal((await api(blank, mine, 'GET', '/home')).status, 429, 'an account has 16')
  ;[...held, ...own].forEach(h => h.end())
  await settled()
  assert.equal((await api(blank, samples[4], 'GET', '/home')).status, 200)
})

test("a visitor's samples may make 300 requests in 5 minutes; another visitor and an account are not counted with them", async () => {
  const cookie = await sampleSignIn(blank)
  const from = { 'cf-connecting-ip': visitor() }
  const ask = (who, headers) => api(blank, who, 'GET', '/keyfacts/0', undefined, headers)
  for (let i = 0; i < 300; i++) assert.equal((await ask(cookie, from)).status, 404)
  assert.deepEqual((await ask(cookie, from)).json, BUSY)
  assert.equal((await ask(cookie, { 'cf-connecting-ip': visitor() })).status, 404)
  const mine = await signInAs(blank, tidal, tidal.addAccount({ username: 'often' }).id)
  assert.equal((await ask(mine, from)).status, 404)
})

test("a sample's JSON may be 1 MB, an account's 4 MB", async () => {
  const body = { title: 'x'.repeat(1_500_000) }
  const sample = await api(blank, await sampleSignIn(blank), 'POST', '/sources', body)
  assert.deepEqual([sample.status, sample.json], [413, { error: 'That is too much to send at once.' }])
  const mine = await signInAs(blank, tidal, tidal.addAccount({ username: 'long' }).id)
  assert.notEqual((await api(blank, mine, 'POST', '/sources', body)).status, 413)
})
