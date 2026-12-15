// The Tidal client against the fake Tidal (and, for replies the fake never gives, small stand-in servers): what each call
// sends, that every call answers { status, body } whatever Tidal said, and that it rejects only when Tidal can't be reached.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import http from 'node:http'
import { startFakeTidal, APP_KEY } from './testing/fake-tidal.mjs'
import { tidalClient, refusalOf } from '../server/tidal-client.mjs'

const fakes = []
const servers = []
after(async () => {
  for (const fake of fakes) await fake.close()
  for (const server of servers) {
    server.closeAllConnections()
    server.close()
  }
})

const sha = verifier => crypto.createHash('sha256').update(verifier).digest('base64url')

async function setup(account = {}) {
  const fake = await startFakeTidal()
  fakes.push(fake)
  const added = fake.addAccount(account)
  const client = tidalClient({ url: fake.url, appKey: APP_KEY })
  return { fake, added, client }
}

/** Signs the account in the way the server does: a verifier, its challenge, a code, then the swap. Returns the grant. */
async function grantFor({ fake, added, client }) {
  const verifier = crypto.randomBytes(32).toString('base64url')
  const reply = await client.token(fake.issueCode(added.id, sha(verifier)), verifier)
  assert.equal(reply.status, 200)
  return reply.body.grant
}

/** A stand-in for Tidal that answers every request with `handler`, for replies the real one never gives. */
async function stub(handler) {
  const server = http.createServer(handler)
  servers.push(server)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

test('the code is swapped with the key, the code and the verifier, and comes back as the account and a grant', async () => {
  const rig = await setup({ username: 'ada', displayName: 'Ada' })
  const verifier = crypto.randomBytes(32).toString('base64url')
  const code = rig.fake.issueCode(rig.added.id, sha(verifier))
  const reply = await rig.client.token(code, verifier)
  assert.equal(reply.status, 200)
  assert.equal(reply.body.account.id, rig.added.id)
  assert.equal(reply.body.account.username, 'ada')
  assert.equal(reply.body.grant, rig.fake.grantsOf(rig.added.id)[0])
  const sent = rig.fake.seen.at(-1)
  assert.equal(sent.method, 'POST')
  assert.equal(sent.path, '/internal/connect/token')
  assert.equal(sent.headers.authorization, `Bearer ${APP_KEY}`)
  assert.equal(sent.headers['x-tidal-grant'], undefined)
  assert.deepEqual(sent.body, { code, codeVerifier: verifier })
  // Refused: the same code again is Tidal's one answer for every bad code.
  const again = await rig.client.token(code, verifier)
  assert.equal(again.status, 400)
  assert.deepEqual(again.body, { error: 'invalid_code' })
})

test('an address given with trailing slashes is called without doubling them', async () => {
  const rig = await setup()
  const grant = await grantFor(rig)
  const slashed = tidalClient({ url: `${rig.fake.url}///`, appKey: APP_KEY })
  assert.equal((await slashed.account(grant)).status, 200)
  assert.equal(rig.fake.seen.at(-1).path, '/internal/account')
})

test('the account check sends the key and the grant', async () => {
  const rig = await setup({ status: 'pending' })
  const grant = await grantFor(rig)
  const reply = await rig.client.account(grant)
  assert.equal(reply.status, 200)
  assert.equal(reply.body.account.status, 'pending')
  const sent = rig.fake.seen.at(-1)
  assert.equal(sent.method, 'GET')
  assert.equal(sent.path, '/internal/account')
  assert.equal(sent.headers.authorization, `Bearer ${APP_KEY}`)
  assert.equal(sent.headers['x-tidal-grant'], grant)
  // A key Tidal does not know is refused, whatever the grant.
  const wrongKey = tidalClient({ url: rig.fake.url, appKey: 'x'.repeat(40) })
  assert.deepEqual((await wrongKey.account(grant)).body, { error: 'Wrong key.' })
})

test("study, the timer and a timer action send the key and the grant, and are always Blank's", async () => {
  const rig = await setup()
  const grant = await grantFor(rig)
  rig.fake.study = id => ({ subjects: [{ id: 7, name: `for ${id}`, color: '#45e6cf' }], exams: [] })
  rig.fake.timer = (id, app, body) => ({ timer: { active: body?.action === 'start' }, subjects: [], who: id, app })

  const study = await rig.client.study(grant)
  assert.equal(study.status, 200)
  assert.equal(study.body.subjects[0].name, `for ${rig.added.id}`)
  let sent = rig.fake.seen.at(-1)
  assert.equal(sent.method, 'GET')
  assert.equal(sent.path, '/internal/study/blank')
  assert.equal(sent.headers.authorization, `Bearer ${APP_KEY}`)
  assert.equal(sent.headers['x-tidal-grant'], grant)

  const timer = await rig.client.timer(grant)
  assert.equal(timer.status, 200)
  assert.equal(timer.body.who, rig.added.id)
  sent = rig.fake.seen.at(-1)
  assert.equal(sent.method, 'GET')
  assert.equal(sent.path, '/internal/timer?app=blank')
  assert.equal(sent.headers['x-tidal-grant'], grant)

  // Another app's name in the body is overwritten, not passed on, and the caller's own object is not changed.
  const mine = { app: 'notes', action: 'start', subjectId: 7, detail: 'Dijkstra' }
  const started = await rig.client.timerAction(grant, mine)
  assert.equal(started.status, 200)
  assert.equal(started.body.timer.active, true)
  sent = rig.fake.seen.at(-1)
  assert.equal(sent.method, 'POST')
  assert.equal(sent.path, '/internal/timer')
  assert.equal(sent.headers['x-tidal-grant'], grant)
  assert.deepEqual(sent.body, { app: 'blank', action: 'start', subjectId: 7, detail: 'Dijkstra' })
  assert.deepEqual(mine, { app: 'notes', action: 'start', subjectId: 7, detail: 'Dijkstra' })
})

test("Tidal's refusals come back as they are: a waiting account, a made-up grant and an ended one", async () => {
  const waiting = await setup({ status: 'pending' })
  const pendingGrant = await grantFor(waiting)
  for (const call of [c => c.study(pendingGrant), c => c.timer(pendingGrant), c => c.timerAction(pendingGrant, { action: 'pause' })]) {
    const reply = await call(waiting.client)
    assert.equal(reply.status, 403)
    assert.deepEqual(reply.body, { error: 'grant_ended', reason: 'pending' })
  }
  const made = await waiting.client.study(crypto.randomBytes(32).toString('base64url'))
  assert.equal(made.status, 401)
  assert.deepEqual(made.body, { error: 'unknown_grant' })

  const rig = await setup()
  const grant = await grantFor(rig)
  rig.fake.endGrants(rig.added.id, 'revoked')
  for (const call of [c => c.account(grant), c => c.study(grant), c => c.timer(grant), c => c.timerAction(grant, { action: 'stop' })]) {
    const reply = await call(rig.client)
    assert.equal(reply.status, 403)
    assert.deepEqual(reply.body, { error: 'grant_ended', reason: 'revoked' })
  }
})

test('refusalOf names only revoked, declined and deleted', () => {
  for (const reason of ['revoked', 'declined', 'deleted']) assert.equal(refusalOf({ status: 403, body: { error: 'grant_ended', reason } }), reason)
  for (const reply of [
    { status: 403, body: { error: 'grant_ended', reason: 'pending' } },
    { status: 403, body: { error: 'grant_ended', reason: 'other' } },
    { status: 403, body: { error: 'grant_ended' } },
    { status: 403, body: { error: 'Not for this app.' } },
    { status: 403, body: { error: 'something_else', reason: 'revoked' } },
    { status: 403, body: null },
    { status: 401, body: { error: 'unknown_grant' } },
    { status: 200, body: { error: 'grant_ended', reason: 'revoked' } },
    { status: 500, body: {} },
    null,
    undefined,
  ]) assert.equal(refusalOf(reply), null, JSON.stringify(reply))
})

test('the deleted accounts need the key and no grant; the sign-in options are public', async () => {
  const rig = await setup()
  await grantFor(rig)
  rig.fake.endGrants(rig.added.id, 'deleted')
  const deleted = await rig.client.deletedAccounts()
  assert.equal(deleted.status, 200)
  assert.equal(deleted.body.accounts[0].id, rig.added.id)
  let sent = rig.fake.seen.at(-1)
  assert.equal(sent.path, '/internal/deleted-accounts')
  assert.equal(sent.headers.authorization, `Bearer ${APP_KEY}`)
  assert.equal(sent.headers['x-tidal-grant'], undefined)

  rig.fake.google = true
  assert.deepEqual((await rig.client.authOptions()).body, { google: true })
  sent = rig.fake.seen.at(-1)
  assert.equal(sent.path, '/api/auth-options')
  assert.equal(sent.headers.authorization, undefined, 'a public route gets no key')
})

test('a network failure rejects, a status failure is passed on, and a reply that is not JSON has no body', async () => {
  const rig = await setup()
  const grant = await grantFor(rig)
  rig.fake.fail = 'network'
  await assert.rejects(rig.client.account(grant))
  await assert.rejects(rig.client.study(grant))
  rig.fake.fail = 502
  const reply = await rig.client.account(grant)
  assert.deepEqual(reply, { status: 502, body: {} })
  assert.equal(refusalOf(reply), null)
  rig.fake.fail = null

  const page = await stub((req, res) => {
    res.writeHead(503, { 'Content-Type': 'text/html' })
    res.end('<h1>Bad gateway</h1>')
  })
  assert.deepEqual(await tidalClient({ url: page, appKey: APP_KEY }).account(grant), { status: 503, body: null })
})

test('a reply far too big to be one is not read, whether or not it says its length', async () => {
  const big = JSON.stringify({ account: { id: 'x' }, padding: 'p'.repeat(3_000_000) })
  const stated = await stub((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(big)
  })
  assert.deepEqual(await tidalClient({ url: stated, appKey: APP_KEY }).account('g'.repeat(43)), { status: 200, body: null })
  const streamed = await stub((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    for (let at = 0; at < big.length; at += 100_000) res.write(big.slice(at, at + 100_000))
    res.end()
  })
  assert.deepEqual(await tidalClient({ url: streamed, appKey: APP_KEY }).account('g'.repeat(43)), { status: 200, body: null })
})

test('a redirect is never followed, so the grant goes nowhere but Tidal', async () => {
  const seen = []
  const elsewhere = await stub((req, res) => {
    seen.push(req.headers)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end('{}')
  })
  const url = await stub((req, res) => {
    res.writeHead(307, { Location: `${elsewhere}/internal/account` })
    res.end()
  })
  await assert.rejects(tidalClient({ url, appKey: APP_KEY }).account('g'.repeat(43)))
  assert.equal(seen.length, 0)
})

// A Tidal that takes the connection and never answers. Each test below tells timeouts apart by which gives up first, and
// checks only that none gives up early, so a busy machine (which can only make timers late) cannot fail them.
test('a Tidal that does not answer rejects at the timeout, and study and the timer give up before the account check', async () => {
  const url = await stub(() => {})
  const client = tidalClient({ url, appKey: APP_KEY, timeoutMs: 3000, shortTimeoutMs: 150 })
  const grant = 'g'.repeat(43)
  let accountDone = false
  const began = Date.now()
  const account = client.account(grant).finally(() => (accountDone = true))
  const short = [client.study(grant), client.timer(grant), client.timerAction(grant, { action: 'pause' })]
  for (const call of short) await assert.rejects(call)
  assert.ok(Date.now() - began >= 140, 'not before their time')
  assert.equal(accountDone, false, 'the account check is still waiting when the short ones have given up')
  await assert.rejects(account)
  assert.ok(Date.now() - began >= 2900, `the account check gave up after ${Date.now() - began} ms, not before its own time`)
})

test('by default study and the timer give up after about two seconds, while the account check waits longer', async () => {
  const url = await stub(() => {})
  const client = tidalClient({ url, appKey: APP_KEY })
  let accountDone = false
  // Left waiting; the stub's connections are closed when the file's tests are over.
  client.account('g'.repeat(43)).catch(() => {}).finally(() => (accountDone = true))
  const began = Date.now()
  await assert.rejects(client.timer('g'.repeat(43)))
  assert.ok(Date.now() - began >= 1900, `the timer gave up after ${Date.now() - began} ms`)
  assert.equal(accountDone, false)
})
