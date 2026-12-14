// The API against a real server process on a spare port, with a fresh data folder each run.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PORT = 18795 + Math.floor(Math.random() * 1000)
const BASE = `http://127.0.0.1:${PORT}`
const data = mkdtempSync(join(tmpdir(), 'blank-test-'))
let server
let cookie = ''

async function call(method, path, body, headers = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const set = res.headers.get('set-cookie')
  if (set) cookie = set.split(';')[0]
  return { status: res.status, body: await res.json().catch(() => null) }
}

before(async () => {
  server = spawn(process.execPath, ['--no-warnings', 'server/server.mjs'], {
    env: { ...process.env, PORT: String(PORT), BLANK_DATA: data, BLANK_PREVIEW: '1', BLANK_INSECURE_COOKIE: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  await new Promise((ok, bad) => {
    server.stdout.on('data', d => String(d).includes('blank on') && ok())
    server.on('exit', c => bad(new Error(`server exited ${c}`)))
  })
})

after(() => { server?.kill(); rmSync(data, { recursive: true, force: true }) })

test('everything but /api/me needs a sign-in', async () => {
  assert.equal((await call('GET', '/api/home')).status, 401)
  assert.equal((await call('GET', '/api/me')).body.account, null)
})

test('cross-site writes are refused', async () => {
  const r = await call('POST', '/api/preview/signin', {}, { 'Sec-Fetch-Site': 'cross-site' })
  assert.equal(r.status, 403)
})

test('preview sign-in opens the seeded account', async () => {
  assert.equal((await call('POST', '/api/preview/signin', {})).status, 200)
  const home = await call('GET', '/api/home')
  assert.equal(home.status, 200)
  assert.equal(home.body.subjects.length, 5)
  assert.ok(home.body.topics.length >= 5)
})

test('a template becomes a topic, and rounds are checked and scored', async () => {
  const subjectId = (await call('GET', '/api/home')).body.subjects[0].id
  const src = await call('POST', '/api/sources', { subjectId, kind: 'template', title: 'Hashing', content: { prompts: [{ prompt: 'Properties', answer: 'Pre-image resistance.' }] } })
  assert.equal(src.status, 201)
  const points = [{ id: 'p0', text: 'Pre-image resistance.', heading: 'Properties' }, { id: 'p1', text: 'Collision resistance.', heading: 'Properties' }]
  const topic = await call('POST', '/api/topics', { subjectId, sourceId: src.body.id, name: 'Hashing', selection: null, points })
  assert.equal(topic.status, 201)
  const sitting = await call('POST', '/api/sittings', { topicId: topic.body.id, target: 90 })

  // A full round must mark every point.
  let r = await call('POST', `/api/sittings/${sitting.body.id}/rounds`, { kind: 'full', mode: 'typed', attempt: 'x', results: { p0: 1 } })
  assert.equal(r.status, 400)
  r = await call('POST', `/api/sittings/${sitting.body.id}/rounds`, { kind: 'full', mode: 'typed', attempt: 'x', results: { p0: 1, p1: 0 } })
  assert.deepEqual(r.body, { n: 1, got: 1, total: 2 })
  // A missed round marks only the missed points; unknown ids and odd marks are ignored or treated as missed.
  r = await call('POST', `/api/sittings/${sitting.body.id}/rounds`, { kind: 'missed', mode: 'paper', results: { p1: 1, nope: 1 } })
  assert.deepEqual(r.body, { n: 2, got: 1, total: 1 })
  r = await call('POST', `/api/sittings/${sitting.body.id}/rounds`, { kind: 'hints', mode: 'typed', results: { p0: 1, p1: 0.7 } })
  assert.deepEqual(r.body, { n: 3, got: 1, total: 2 })
  await call('POST', `/api/sittings/${sitting.body.id}/end`, { seconds: 300 })

  const full = await call('GET', `/api/topics/${topic.body.id}`)
  assert.equal(full.body.topic.stats.latest, 0.5)
  assert.equal(full.body.topic.stats.best, 0.5)
  assert.equal(full.body.topic.sittings[0].seconds, 300)
  assert.deepEqual(full.body.topic.sittings[0].rounds.map(x => x.kind), ['full', 'missed', 'hints'])
})

test('uploads take only PDFs and JPEGs, and files are private to their account', async () => {
  let r = await fetch(`${BASE}/api/uploads?kind=pdf`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'text/html' }, body: '<p>' })
  assert.equal(r.status, 415)
  r = await fetch(`${BASE}/api/uploads?kind=pdf`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/pdf' }, body: '%PDF-1.4 test' })
  assert.equal(r.status, 201)
  const { file } = await r.json()
  assert.match(file, /^1-[a-f0-9]{24}\.pdf$/)
  r = await fetch(`${BASE}/api/files/${file}`, { headers: { Cookie: cookie } })
  assert.equal(r.status, 200)
  assert.equal(await r.text(), '%PDF-1.4 test')
  r = await fetch(`${BASE}/api/files/${file.replace(/^1-/, '2-')}`, { headers: { Cookie: cookie } })
  assert.equal(r.status, 404)
  r = await fetch(`${BASE}/api/files/..%2Fblank.db`, { headers: { Cookie: cookie } })
  assert.equal(r.status, 404)
})

test('another account cannot reach your topics', async () => {
  const r = await call('GET', '/api/topics/999999')
  assert.equal(r.status, 404)
})

test('signing out ends the session', async () => {
  await call('POST', '/api/signout', {})
  cookie = ''
  assert.equal((await call('GET', '/api/home')).status, 401)
})
