// Signing in through Tidal: the real Blank server as a child process against the fake Tidal (and, for replies the fake
// would never give, a stub). Sessions, signing out, the cross-site checks and the preview's sample sign-in.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { startFakeTidal, APP_KEY } from './testing/fake-tidal.mjs'
import { ADMIN_ID, startBlank, signInAs, sampleSignIn, api, cookiesSet, visitor } from './testing/rig.mjs'
import { flowCookie } from '../server/auth.mjs'
import './testing/warnings.mjs'

const DAY = 24 * 60 * 60 * 1000
const B64_43 = /^[A-Za-z0-9_-]{43}$/
const sha = text => crypto.createHash('sha256').update(text).digest('hex')
const TOKEN = '/internal/connect/token'

let tidal
let shared // one server for the tests that need nothing of their own
before(async () => {
  tidal = await startFakeTidal()
  shared = await startBlank({}, { tidal })
})
after(async () => {
  await shared?.stop()
  await tidal?.close()
})

/** A server for one test, stopped when the test is over. */
async function withBlank(t, env, options) {
  const blank = await startBlank(env, { tidal, ...options })
  t.after(() => blank.stop())
  return blank
}

const start = (blank, query = 'via=password', headers = { 'cf-connecting-ip': visitor() }) =>
  fetch(`${blank.base}/auth/start?${query}`, { redirect: 'manual', headers })

/** /auth/start as a browser would, then the pieces a callback needs. */
async function begin(blank, headers = { 'cf-connecting-ip': visitor() }) {
  const res = await start(blank, 'via=password', headers)
  const to = new URL(res.headers.get('location'))
  return { state: to.searchParams.get('state'), challenge: to.searchParams.get('code_challenge'), flow: `blank_flow=${cookiesSet(res).blank_flow}` }
}

const callback = (blank, { code, state, cookie, headers = {} }) =>
  fetch(`${blank.base}/auth/callback?code=${code}&state=${state}`, { redirect: 'manual', headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers } })

const setCookies = res => res.headers.getSetCookie()
const clearsFlow = res => setCookies(res).some(c => /^blank_flow=;.*Path=\/auth;.*Max-Age=0/.test(c))
const givesSession = res => setCookies(res).some(c => c.startsWith('blank_session=') && !/Max-Age=0/.test(c))
const sessionLine = res => setCookies(res).find(c => c.startsWith('blank_session='))
/** The session token inside 'blank_session=<token>'. */
const tokenOf = cookie => cookie.split('=')[1]
/** The verifier inside a flow cookie (readable here only because the test decodes the signed payload). */
const verifierOf = flow => JSON.parse(Buffer.from(flow.split('=')[1].split('.')[0], 'base64url').toString()).verifier

/* ---------- Starting a sign-in ---------- */

test('start sets a signed flow cookie and goes to Tidal', async () => {
  const res = await start(shared)
  assert.equal(res.status, 302)
  const to = res.headers.get('location')
  assert.ok(to.startsWith('http://tidal.test/connect?app=blank&state='), to)
  const url = new URL(to)
  assert.deepEqual([...url.searchParams.keys()], ['app', 'state', 'code_challenge', 'via'])
  assert.match(url.searchParams.get('state'), B64_43)
  assert.match(url.searchParams.get('code_challenge'), B64_43)
  assert.equal(url.searchParams.get('via'), 'password')
  const [cookie, ...more] = setCookies(res)
  assert.equal(more.length, 0)
  assert.ok(cookie.startsWith('blank_flow='))
  for (const part of ['Path=/auth', 'HttpOnly', 'SameSite=Lax', 'Max-Age=600']) assert.ok(cookie.includes(`; ${part}`), `${part} in ${cookie}`)
  assert.doesNotMatch(cookie, /Domain=/i)
  assert.doesNotMatch(cookie, /Secure/)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  // Over HTTPS the cookie is a __Host- one (see the cookie tests below); the other two ways in go the same way.
  const secure = await start(shared, 'via=google', { 'X-Forwarded-Proto': 'https', 'cf-connecting-ip': visitor() })
  assert.match(setCookies(secure)[0], /^__Host-blank_flow=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/)
  assert.equal(new URL(secure.headers.get('location')).searchParams.get('via'), 'google')
  const signup = await start(shared, 'via=signup')
  assert.equal(new URL(signup.headers.get('location')).searchParams.get('via'), 'signup')
})

test('the state and the challenge are new every time, and the challenge is the hash of the verifier in the signed cookie', async () => {
  const a = await begin(shared)
  const b = await begin(shared)
  assert.notEqual(a.state, b.state)
  assert.notEqual(a.challenge, b.challenge)
  const payload = JSON.parse(Buffer.from(a.flow.split('=')[1].split('.')[0], 'base64url').toString())
  assert.equal(payload.state, a.state)
  assert.match(payload.verifier, B64_43)
  assert.equal(crypto.createHash('sha256').update(payload.verifier).digest('base64url'), a.challenge)
  assert.ok(payload.exp > Date.now() + 590_000 && payload.exp <= Date.now() + 600_000)
})

test('a way in other than password, google or signup is refused, with no cookie', async () => {
  for (const query of ['via=sms', 'via=', '', 'via=PASSWORD', 'via=password%20', 'via[]=password', 'via=password&via=google']) {
    const res = await start(shared, query)
    assert.equal(res.status, 302, query)
    assert.equal(res.headers.get('location'), '/?signin=failed', query)
    assert.equal(setCookies(res).length, 0, `${query}: no flow cookie for a start that goes nowhere`)
  }
})

test('start without the Tidal settings fails', async t => {
  for (const env of [{ TIDAL_PUBLIC_URL: '' }, { TIDAL_APP_KEY: '' }]) {
    const blank = await withBlank(t, env)
    const res = await start(blank)
    assert.equal(res.headers.get('location'), '/?signin=failed', JSON.stringify(env))
    assert.equal(setCookies(res).length, 0)
  }
})

/** One /auth/start from a chosen local address, claiming to be `as` through the tunnel's header. Resolves to the Location. */
function startFrom(base, { from, as } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${base}/auth/start?via=password`, { localAddress: from, headers: as ? { 'cf-connecting-ip': as } : {} }, async res => {
      for await (const chunk of res) void chunk
      resolve(res.headers.location)
    })
    req.on('error', reject)
    req.end()
  })
}
const BUSY = '/?signin=failed&reason=busy'

test('the 31st start from one address in 15 minutes is refused, and another address is not', async t => {
  const blank = await withBlank(t)
  for (let i = 1; i <= 30; i++) {
    const res = await start(blank, 'via=password', { 'cf-connecting-ip': '198.51.100.1' })
    assert.ok(res.headers.get('location').startsWith('http://tidal.test/connect'), `start ${i}`)
  }
  const res = await start(blank, 'via=password', { 'cf-connecting-ip': '198.51.100.1' })
  assert.equal(res.status, 302)
  assert.equal(res.headers.get('location'), BUSY)
  assert.equal(setCookies(res).length, 0)
  const other = await start(blank, 'via=password', { 'cf-connecting-ip': '198.51.100.2' })
  assert.ok(other.headers.get('location').startsWith('http://tidal.test/connect'), 'another visitor is not limited')
  // Starts that go nowhere do not use the allowance up.
  for (let i = 0; i < 40; i++) await start(blank, 'via=sms', { 'cf-connecting-ip': '198.51.100.3' })
  assert.ok((await start(blank, 'via=password', { 'cf-connecting-ip': '198.51.100.3' })).headers.get('location').startsWith('http://tidal.test/connect'))
})

test('a connection from elsewhere cannot name a new visitor each try to dodge the start limit', async t => {
  const blank = await withBlank(t)
  // 127.0.0.2 stands in for someone on the LAN: it is not the tunnel's address (127.0.0.1) or the server's own.
  const places = []
  try {
    for (let i = 1; i <= 31; i++) places.push(await startFrom(blank.base, { from: '127.0.0.2', as: `198.51.100.${i}` }))
  } catch (err) {
    if (err.code === 'EADDRNOTAVAIL') return t.skip('this machine cannot connect from 127.0.0.2')
    throw err
  }
  assert.equal(places.filter(p => p.startsWith('http://tidal.test/connect')).length, 30, 'the header is ignored, so thirty starts use the limit up')
  assert.equal(places[30], BUSY)
})

test('an IPv6 visitor is counted by their /64, so new addresses from one network do not dodge the start limit', async t => {
  const blank = await withBlank(t)
  for (let i = 1; i <= 30; i++) {
    const res = await start(blank, 'via=password', { 'cf-connecting-ip': `2001:db8:1:2::${i.toString(16)}` })
    assert.ok(res.headers.get('location').startsWith('http://tidal.test/connect'), `start ${i}`)
  }
  assert.equal((await start(blank, 'via=password', { 'cf-connecting-ip': '2001:db8:1:2:ffff:ffff:ffff:ffff' })).headers.get('location'), BUSY)
  assert.ok((await start(blank, 'via=password', { 'cf-connecting-ip': '2001:db8:1:3::1' })).headers.get('location').startsWith('http://tidal.test/connect'),
    'the next /64 is another visitor')
})

/* ---------- Coming back from Tidal ---------- */

test('a full sign-in swaps the code with the key and the verifier, sets blank_session and goes to /', async () => {
  const account = tidal.addAccount({ username: 'maya', displayName: 'Maya' })
  const s = await begin(shared)
  const code = tidal.issueCode(account.id, s.challenge)
  const res = await callback(shared, { code, state: s.state, cookie: s.flow })
  assert.equal(res.status, 302)
  assert.equal(res.headers.get('location'), '/')
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.ok(clearsFlow(res), 'the flow cookie is cleared')
  const line = sessionLine(res)
  for (const part of ['Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=7776000']) assert.ok(line.includes(`; ${part}`), `${part} in ${line}`)
  assert.doesNotMatch(line, /Domain=/i)
  assert.doesNotMatch(line, /Secure/)
  assert.match(tokenOf(line.split(';')[0]), B64_43)

  const sent = tidal.seen.findLast(r => r.path === '/internal/connect/token')
  assert.equal(sent.headers.authorization, `Bearer ${APP_KEY}`)
  assert.equal(sent.body.code, code)
  assert.equal(sent.body.codeVerifier, verifierOf(s.flow))
  assert.equal(crypto.createHash('sha256').update(sent.body.codeVerifier).digest('base64url'), s.challenge)

  const cookie = line.split(';')[0]
  const me = await api(shared, cookie, 'GET', '/me')
  assert.equal(me.status, 200)
  assert.equal(me.headers.get('cache-control'), 'no-store')
  assert.deepEqual(me.json, {
    account: { id: account.id, username: 'maya', displayName: 'Maya', status: 'approved', role: 'user' },
    tidalUrl: 'http://tidal.test',
    preview: false,
  })
  // The new account has an empty sky of its own.
  const home = await api(shared, cookie, 'GET', '/home')
  assert.equal(home.status, 200)
  assert.equal(home.json.stars.length, 0)
})

const HTTPS = { 'X-Forwarded-Proto': 'https' }
const hostSession = res => setCookies(res).find(c => c.startsWith('__Host-blank_session='))

/** A sign-in over HTTPS, as a browser on the tunnel makes it. Returns the reply and the cookies' values. */
async function signInOverHttps(blank, accountId) {
  const headers = { ...HTTPS, 'cf-connecting-ip': visitor() }
  const res = await start(blank, 'via=password', headers)
  const to = new URL(res.headers.get('location'))
  const flow = cookiesSet(res)['__Host-blank_flow']
  const done = await callback(blank, {
    code: tidal.issueCode(accountId, to.searchParams.get('code_challenge')),
    state: to.searchParams.get('state'),
    cookie: `__Host-blank_flow=${flow}`,
    headers,
  })
  return { res, done, flow, state: to.searchParams.get('state'), challenge: to.searchParams.get('code_challenge'), token: cookiesSet(done)['__Host-blank_session'] }
}

test('over HTTPS the cookies are __Host- ones: Secure, Path=/, no Domain, and nothing under the plain names', async () => {
  const account = tidal.addAccount()
  const { res, done, token } = await signInOverHttps(shared, account.id)
  assert.equal(setCookies(res).length, 1)
  assert.match(setCookies(res)[0], /^__Host-blank_flow=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/)
  assert.equal(done.headers.get('location'), '/')
  const lines = setCookies(done)
  assert.equal(lines.length, 2)
  assert.ok(lines.includes('__Host-blank_flow=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure'), 'the flow cookie is cleared where it was set')
  assert.match(hostSession(done), /^__Host-blank_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=7776000; Secure$/)
  for (const line of [...setCookies(res), ...lines]) assert.doesNotMatch(line, /Domain=/i)
  const me = await api(shared, `__Host-blank_session=${token}`, 'GET', '/me', undefined, HTTPS)
  assert.equal(me.json.account.id, account.id)
  // Signing out over HTTPS clears the __Host- cookie.
  const out = await api(shared, `__Host-blank_session=${token}`, 'POST', '/logout', undefined, HTTPS)
  assert.deepEqual(out.headers.getSetCookie(), ['__Host-blank_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure'])
  assert.equal((await api(shared, `__Host-blank_session=${token}`, 'GET', '/me', undefined, HTTPS)).json.account, null)
})

test('over HTTPS a plain blank_session or blank_flow is never read, so one planted from a sibling subdomain does nothing', async () => {
  const victim = tidal.addAccount({ username: 'victim' })
  const planter = tidal.addAccount({ username: 'planter' })
  const mine = (await signInOverHttps(shared, victim.id)).token
  const theirs = (await signInOverHttps(shared, planter.id)).token
  // The planter's token under the plain name: alone it is nobody, and beside the victim's own cookie (either order) it is ignored.
  assert.equal((await api(shared, `blank_session=${theirs}`, 'GET', '/me', undefined, HTTPS)).json.account, null)
  for (const cookie of [`blank_session=${theirs}; __Host-blank_session=${mine}`, `__Host-blank_session=${mine}; blank_session=${theirs}`]) {
    assert.equal((await api(shared, cookie, 'GET', '/me', undefined, HTTPS)).json.account.username, 'victim', cookie.slice(0, 20))
  }
  assert.equal((await api(shared, `blank_session=${theirs}`, 'GET', '/home', undefined, HTTPS)).status, 401)
  // A planted plain flow cookie, even one Blank signed, does not finish a sign-in over HTTPS.
  const planted = await start(shared, 'via=password', { ...HTTPS, 'cf-connecting-ip': visitor() })
  const to = new URL(planted.headers.get('location'))
  const flow = cookiesSet(planted)['__Host-blank_flow']
  const finish = cookie => callback(shared, {
    code: tidal.issueCode(planter.id, to.searchParams.get('code_challenge')),
    state: to.searchParams.get('state'),
    cookie,
    headers: HTTPS,
  })
  const res = await finish(`blank_flow=${flow}`)
  assert.equal(res.headers.get('location'), '/?signin=failed')
  assert.equal(hostSession(res), undefined)
  assert.equal(cookiesSet(res).blank_session, undefined)
  assert.ok(hostSession(await finish(`__Host-blank_flow=${flow}`)), 'the same value under its own name does work: the name was the only fault')
  // And over plain HTTP the __Host- names are not read either: each scheme has its own names.
  assert.equal((await api(shared, `__Host-blank_session=${mine}`, 'GET', '/me')).json.account, null)
})

/**
 * One GET with a Cookie header written byte for byte as given (each character one byte, as Node writes header text), so
 * a raw 0xA0 really goes out, as a browser sends a cookie whose name starts with that byte. Resolves to the status, the
 * redirect and the body.
 */
function rawGet(base, route, cookie, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${base}${route}`, { headers: { ...headers, Cookie: cookie } }, res => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', d => (body += d))
      res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location, setCookie: res.headers['set-cookie'] ?? [], body }))
    })
    req.on('error', reject)
    req.end()
  })
}

test('over HTTPS a cookie named with a raw 0xA0 byte before __Host-blank_session or __Host-blank_flow is not read', async () => {
  // First, that the byte really goes out: a server that shows what it got.
  const echo = http.createServer((req, res) => res.end(JSON.stringify([...req.headers.cookie].map(c => c.charCodeAt(0)).slice(0, 2))))
  await new Promise(resolve => echo.listen(0, '127.0.0.1', resolve))
  try {
    const seen = await rawGet(`http://127.0.0.1:${echo.address().port}`, '/', '\u00a0__Host-blank_session=x')
    assert.deepEqual(JSON.parse(seen.body), [0xa0, 0x5f], 'the cookie header starts with the raw byte 0xA0, then the name')
  } finally {
    echo.close()
  }

  const victim = tidal.addAccount({ username: 'victim' })
  const planter = tidal.addAccount({ username: 'planter' })
  const mine = (await signInOverHttps(shared, victim.id)).token
  const theirs = (await signInOverHttps(shared, planter.id)).token
  const me = async cookie => JSON.parse((await rawGet(shared.base, '/api/me', cookie, HTTPS)).body).account?.username ?? null
  // The planter's own valid session, under the lookalike name: alone it is nobody, and before or after the victim's own
  // cookie it is ignored.
  assert.equal(await me(`\u00a0__Host-blank_session=${theirs}`), null)
  assert.equal(await me(`\u00a0__Host-blank_session=${theirs}; __Host-blank_session=${mine}`), 'victim')
  assert.equal(await me(`__Host-blank_session=${mine}; \u00a0__Host-blank_session=${theirs}`), 'victim')
  assert.equal((await rawGet(shared.base, '/api/home', `\u00a0__Host-blank_session=${theirs}`, HTTPS)).status, 401)

  // The planter's own sign-in, started and signed by Blank, under the lookalike flow name: it does not finish.
  const planted = await start(shared, 'via=password', { ...HTTPS, 'cf-connecting-ip': visitor() })
  const to = new URL(planted.headers.get('location'))
  const flow = cookiesSet(planted)['__Host-blank_flow']
  const route = () => `/auth/callback?code=${tidal.issueCode(planter.id, to.searchParams.get('code_challenge'))}&state=${to.searchParams.get('state')}`
  for (const cookie of [`\u00a0__Host-blank_flow=${flow}`, `\u00a0__Host-blank_flow=${flow}; __Host-blank_session=${mine}`]) {
    const res = await rawGet(shared.base, route(), cookie, HTTPS)
    assert.equal(res.status, 302)
    assert.equal(res.location, '/?signin=failed', JSON.stringify(cookie.slice(0, 25)))
    assert.equal(res.setCookie.some(line => line.startsWith('__Host-blank_session=') && !line.includes('Max-Age=0')), false)
  }
  assert.equal(await me(`__Host-blank_session=${mine}`), 'victim', 'the victim is still themselves')
  // The same value under its real name does finish: the lookalike name was the only fault.
  const real = await rawGet(shared.base, route(), `__Host-blank_flow=${flow}`, HTTPS)
  assert.equal(real.location, '/')
})

test('over HTTPS a sliding session renews the __Host- cookie', async () => {
  const account = tidal.addAccount()
  const { token } = await signInOverHttps(shared, account.id)
  const db = await shared.db()
  db.prepare('update sessions set last_seen = ? where hash = ?').run(Date.now() - 2 * DAY, sha(token))
  const res = await api(shared, `__Host-blank_session=${token}`, 'GET', '/me', undefined, HTTPS)
  assert.equal(res.json.account.id, account.id)
  assert.deepEqual(res.headers.getSetCookie(), [`__Host-blank_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=7776000; Secure`])
})

test('over plain HTTP the cookies keep their plain names', async () => {
  const account = tidal.addAccount()
  const s = await begin(shared)
  assert.ok(s.flow.startsWith('blank_flow='))
  const res = await callback(shared, { code: tidal.issueCode(account.id, s.challenge), state: s.state, cookie: s.flow })
  assert.ok(setCookies(res).includes('blank_flow=; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=0'))
  assert.match(sessionLine(res), /^blank_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=7776000$/)
  assert.equal(setCookies(res).some(c => c.startsWith('__Host-')), false)
})

test("the admin's role is admin, and Tidal's word for the role makes no one the admin here", async () => {
  if (!tidal.accounts.has(ADMIN_ID)) tidal.addAccount({ id: ADMIN_ID, username: 'nathaniel', role: 'admin' })
  const admin = await signInAs(shared, tidal, ADMIN_ID)
  assert.equal((await api(shared, admin, 'GET', '/me')).json.account.role, 'admin')
  const other = tidal.addAccount({ role: 'admin' })
  const cookie = await signInAs(shared, tidal, other.id)
  assert.equal((await api(shared, cookie, 'GET', '/me')).json.account.role, 'user')
})

test('only a hash of the session is stored, the grant is kept for Tidal calls, and the files are for the owner only', async () => {
  const account = tidal.addAccount()
  const cookie = await signInAs(shared, tidal, account.id)
  const token = tokenOf(cookie)
  const db = await shared.db()
  const row = db.prepare('select id, "grant" from accounts where tidal_id = ?').get(account.id)
  const sessions = db.prepare('select * from sessions where account_id = ?').all(row.id)
  assert.equal(sessions.length, 1)
  assert.deepEqual(Object.keys(sessions[0]).sort(), ['account_id', 'created', 'hash', 'last_seen'])
  assert.equal(sessions[0].hash, sha(token))
  assert.equal(row.grant, tidal.grantsOf(account.id).at(-1))
  // Nowhere in the database files is the token itself.
  const bytes = ['blank.db', 'blank.db-wal'].map(name => path.join(shared.dataDir, name)).filter(fs.existsSync).map(file => fs.readFileSync(file).toString('latin1')).join('')
  assert.ok(!bytes.includes(token), 'the token is not stored')
  assert.ok(bytes.includes(sha(token)), 'its hash is')
  for (const name of ['blank.db', 'flow-key']) assert.equal(fs.statSync(path.join(shared.dataDir, name)).mode & 0o777, 0o600, name)
  assert.equal(fs.statSync(path.join(shared.dataDir, 'flow-key')).size, 32)
})

test('a wrong state, a missing or damaged flow cookie, or a reused code fails, with no session', async () => {
  const account = tidal.addAccount()
  const failed = (res, why) => {
    assert.equal(res.status, 302, why)
    assert.equal(res.headers.get('location'), '/?signin=failed', why)
    assert.ok(!givesSession(res), `${why}: no session`)
    assert.ok(clearsFlow(res), `${why}: the flow cookie is cleared`)
  }
  const a = await begin(shared)
  failed(await callback(shared, { code: tidal.issueCode(account.id, a.challenge), state: crypto.randomBytes(32).toString('base64url'), cookie: a.flow }), 'a wrong state')

  const b = await begin(shared)
  failed(await callback(shared, { code: tidal.issueCode(account.id, b.challenge), state: b.state }), 'no flow cookie')

  const c = await begin(shared)
  const code = tidal.issueCode(account.id, c.challenge)
  assert.ok(givesSession(await callback(shared, { code, state: c.state, cookie: c.flow })))
  failed(await callback(shared, { code, state: c.state, cookie: c.flow }), 'a reused code')

  const d = await begin(shared)
  const dCode = tidal.issueCode(account.id, d.challenge)
  const [payload, mac] = d.flow.split('=')[1].split('.')
  failed(await callback(shared, { code: dCode, state: d.state, cookie: `blank_flow=${payload}.${mac.slice(1)}A` }), 'a signature changed')
  failed(await callback(shared, { code: dCode, state: d.state, cookie: `blank_flow=${payload}` }), 'no signature')
  // A payload of our own making with a signature from another cookie.
  const forged = Buffer.from(JSON.stringify({ state: d.state, verifier: 'v'.repeat(43), exp: Date.now() + 600_000 })).toString('base64url')
  failed(await callback(shared, { code: dCode, state: d.state, cookie: `blank_flow=${forged}.${mac}` }), 'a payload of our own')
  failed(await fetch(`${shared.base}/auth/callback`, { redirect: 'manual', headers: { Cookie: d.flow } }), 'no code or state')
  failed(await callback(shared, { code: '', state: d.state, cookie: d.flow }), 'an empty code')
  failed(await callback(shared, { code: 'x'.repeat(500), state: d.state, cookie: d.flow }), 'a code that is too long')
  failed(await callback(shared, { code: dCode, state: '', cookie: d.flow }), 'an empty state')
})

test('a sign-in cookie carries one sign-in back from Tidal: its state is used up, and Tidal is not asked again', async () => {
  const id = tidal.addAccount({ username: 'twice' }).id
  const { state, challenge, flow } = await begin(shared)
  const back = () => callback(shared, { code: tidal.issueCode(id, challenge), state, cookie: flow })
  assert.ok(givesSession(await back()))
  const asked = tidal.calls(TOKEN)
  const again = await back()
  assert.equal(again.headers.get('location'), '/?signin=failed')
  assert.ok(!givesSession(again))
  assert.equal(tidal.calls(TOKEN), asked)
})

test('coming back from Tidal is limited by address, so made-up codes are not passed on for ever', async () => {
  const headers = { 'cf-connecting-ip': visitor() }
  const went = []
  for (let i = 0; i < 31; i++) {
    // Each starts from another address, so only the way back is counted.
    const { state, flow } = await begin(shared)
    went.push((await callback(shared, { code: 'A'.repeat(43), state, cookie: flow, headers })).headers.get('location'))
  }
  assert.deepEqual([...new Set(went.slice(0, 30))], ['/?signin=failed'])
  assert.equal(went[30], '/?signin=failed&reason=busy')
})

test('a code started in one browser cannot be pushed into another', async () => {
  const attacker = tidal.addAccount({ username: 'attacker' })
  const theirs = await begin(shared)
  const code = tidal.issueCode(attacker.id, theirs.challenge)
  // The victim's browser has its own flow; the attacker's state and code do not fit it.
  const victim = await begin(shared)
  const res = await callback(shared, { code, state: theirs.state, cookie: victim.flow })
  assert.equal(res.headers.get('location'), '/?signin=failed')
  assert.ok(!givesSession(res))
  // With the victim's own state but the attacker's code, Tidal refuses the victim's verifier.
  const stolen = tidal.issueCode(attacker.id, theirs.challenge)
  const res2 = await callback(shared, { code: stolen, state: victim.state, cookie: victim.flow })
  assert.equal(res2.headers.get('location'), '/?signin=failed')
  assert.ok(!givesSession(res2))
})

test('a flow cookie that has run out is refused', async () => {
  const account = tidal.addAccount()
  const s = await begin(shared)
  // Made with the real key (read back from disk) but already past its time: only the expiry is wrong.
  const key = fs.readFileSync(path.join(shared.dataDir, 'flow-key'))
  const verifier = verifierOf(s.flow)
  const old = flowCookie(key).make({ state: s.state, verifier }, Date.now() - 601_000)
  const res = await callback(shared, { code: tidal.issueCode(account.id, s.challenge), state: s.state, cookie: `blank_flow=${old}` })
  assert.equal(res.headers.get('location'), '/?signin=failed')
  assert.ok(!givesSession(res))
  // The same cookie made now is accepted, which shows the expiry was the only fault.
  const fresh = flowCookie(key).make({ state: s.state, verifier }, Date.now())
  assert.ok(givesSession(await callback(shared, { code: tidal.issueCode(account.id, s.challenge), state: s.state, cookie: `blank_flow=${fresh}` })))
})

test("Tidal unreachable at the callback lands on /?signin=unreachable; Tidal's own error is a failed sign-in", async () => {
  const account = tidal.addAccount()
  const s = await begin(shared)
  tidal.fail = 'network'
  try {
    const res = await callback(shared, { code: tidal.issueCode(account.id, s.challenge), state: s.state, cookie: s.flow })
    assert.equal(res.status, 302)
    assert.equal(res.headers.get('location'), '/?signin=unreachable')
    assert.ok(clearsFlow(res))
    assert.ok(!givesSession(res))
  } finally {
    tidal.fail = null
  }
  tidal.fail = 500
  try {
    const s2 = await begin(shared)
    const res = await callback(shared, { code: tidal.issueCode(account.id, s2.challenge), state: s2.state, cookie: s2.flow })
    assert.equal(res.headers.get('location'), '/?signin=failed')
    assert.ok(!givesSession(res))
  } finally {
    tidal.fail = null
  }
})

test('a declined account is refused at the callback', async () => {
  const account = tidal.addAccount()
  const s = await begin(shared)
  const code = tidal.issueCode(account.id, s.challenge)
  tidal.accounts.get(account.id).status = 'declined'
  const res = await callback(shared, { code, state: s.state, cookie: s.flow })
  assert.equal(res.headers.get('location'), '/?signin=failed')
  assert.ok(!givesSession(res))
})

/** A stand-in for Tidal that gives whatever reply a test sets, for answers the real one never gives. */
async function startStub() {
  const stub = {
    reply: { status: 200, body: null },
    url: '',
    close() {
      server.closeAllConnections()
      return new Promise(resolve => server.close(resolve))
    },
  }
  const server = http.createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      res.writeHead(stub.reply.status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(stub.reply.body))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  stub.url = `http://127.0.0.1:${server.address().port}`
  return stub
}

test('an odd reply from Tidal never starts a session or keeps an account', async t => {
  const stub = await startStub()
  t.after(() => stub.close())
  const blank = await withBlank(t, { TIDAL_URL: stub.url })
  const good = { id: crypto.randomUUID(), username: 'u', displayName: 'U', status: 'approved', role: 'user' }
  const grant = crypto.randomBytes(32).toString('base64url')
  const cases = {
    'a declined account that Tidal let through': { status: 200, body: { account: { ...good, status: 'declined' }, grant } },
    'an unknown status': { status: 200, body: { account: { ...good, status: 'banned' }, grant } },
    'an unknown role': { status: 200, body: { account: { ...good, role: 'root' }, grant } },
    'no role': { status: 200, body: { account: { ...good, role: undefined }, grant } },
    'an id in capitals': { status: 200, body: { account: { ...good, id: good.id.toUpperCase() }, grant } },
    'an id that is a path': { status: 200, body: { account: { ...good, id: '../../x' }, grant } },
    'an id that is a number': { status: 200, body: { account: { ...good, id: 7 }, grant } },
    'an id that is a sample id': { status: 200, body: { account: { ...good, id: 'sample-1' }, grant } },
    'a grant that is too short': { status: 200, body: { account: good, grant: 'abc' } },
    'a grant with odd characters': { status: 200, body: { account: good, grant: `${grant.slice(1)}/` } },
    'a grant that is not a string': { status: 200, body: { account: good, grant: 7 } },
    'no grant': { status: 200, body: { account: good } },
    'no account': { status: 200, body: { grant } },
    'an account that is not an object': { status: 200, body: { account: 'x', grant } },
    'a name that is not text': { status: 200, body: { account: { ...good, username: { a: 1 } }, grant } },
    'a name far too long': { status: 200, body: { account: { ...good, displayName: 'n'.repeat(5000) }, grant } },
    'a body that is not JSON': { status: 200, body: null },
    'invalid_code': { status: 400, body: { error: 'invalid_code' } },
    'a 201': { status: 201, body: { account: good, grant } },
    'a 500': { status: 500, body: {} },
  }
  for (const [name, reply] of Object.entries(cases)) {
    stub.reply = reply
    const s = await begin(blank)
    const res = await callback(blank, { code: crypto.randomBytes(32).toString('base64url'), state: s.state, cookie: s.flow })
    assert.equal(res.headers.get('location'), '/?signin=failed', name)
    assert.ok(!givesSession(res), name)
    assert.ok(clearsFlow(res), name)
  }
  const db = await blank.db()
  assert.equal(db.prepare('select count(*) as n from accounts').get().n, 0, 'no account was kept')
  // The same account, said properly, does get in: the cases above failed for their own faults.
  stub.reply = { status: 200, body: { account: good, grant } }
  const s = await begin(blank)
  assert.ok(givesSession(await callback(blank, { code: crypto.randomBytes(32).toString('base64url'), state: s.state, cookie: s.flow })))
})

test('nothing the log says holds the code, the state, the verifier, the grant or the session', async t => {
  const blank = await withBlank(t)
  const account = tidal.addAccount()
  const s = await begin(blank)
  const code = tidal.issueCode(account.id, s.challenge)
  const done = await callback(blank, { code, state: s.state, cookie: s.flow })
  const token = tokenOf(sessionLine(done).split(';')[0])
  const bad = await begin(blank)
  await callback(blank, { code: 'abc', state: bad.state, cookie: bad.flow })
  await callback(blank, { code: 'abc', state: 'not-the-state', cookie: bad.flow })
  const out = blank.output()
  for (const secret of [code, s.state, verifierOf(s.flow), tidal.grantsOf(account.id)[0], token, sha(token), bad.state]) {
    assert.ok(!out.includes(secret), 'a secret is in the log')
  }
  assert.match(out, /Sign-in failed/)
})

/* ---------- Who can reach what ---------- */

// Every data route, with a body where it takes one. None of them may answer a caller who is waiting or signed out.
const DATA_ROUTES = [
  ['GET', '/home'], ['GET', '/sky'], ['GET', '/sources'], ['GET', '/sources/1'], ['POST', '/sources', {}], ['PUT', '/sources/1', {}],
  ['GET', '/keyfacts/1'], ['POST', '/uploads?kind=pdf', {}], ['GET', `/files/1-${'a'.repeat(24)}.pdf`], ['POST', '/topics', {}],
  ['GET', '/topics/1'], ['PUT', '/topics/1', {}], ['DELETE', '/topics/1'], ['POST', '/topics/1/nova-seen', {}], ['POST', '/sittings', {}],
  ['POST', '/sittings/1/rounds', {}], ['POST', '/sittings/1/end', {}], ['POST', '/cards', {}],
]

test('a waiting account gets /api/me and nothing else, and can still sign out', async () => {
  const account = tidal.addAccount({ status: 'pending', username: 'wanda' })
  const cookie = await signInAs(shared, tidal, account.id)
  const me = await api(shared, cookie, 'GET', '/me')
  assert.equal(me.status, 200)
  assert.equal(me.json.account.status, 'pending')
  assert.equal(me.json.account.username, 'wanda')
  for (const [method, route, body] of DATA_ROUTES) {
    const res = await api(shared, cookie, method, route, body)
    assert.equal(res.status, 403, `${method} ${route}`)
    assert.deepEqual(res.json, { error: 'Your account is waiting for approval.' }, `${method} ${route}`)
  }
  assert.equal((await api(shared, cookie, 'POST', '/logout')).status, 200)
  assert.equal((await api(shared, cookie, 'GET', '/me')).json.account, null)
})

test('signed out, every data route says to sign in; /api/me and /api/auth-options answer', async () => {
  for (const [method, route, body] of DATA_ROUTES) {
    const res = await api(shared, null, method, route, body)
    assert.equal(res.status, 401, `${method} ${route}`)
    assert.deepEqual(res.json, { error: 'Sign in first.' }, `${method} ${route}`)
  }
  const me = await api(shared, null, 'GET', '/me')
  assert.equal(me.status, 200)
  assert.deepEqual(me.json, { account: null, tidalUrl: 'http://tidal.test', preview: false })
  assert.equal(me.headers.get('cache-control'), 'no-store')
  const options = await api(shared, null, 'GET', '/auth-options')
  assert.equal(options.status, 200)
  assert.equal(typeof options.json.google, 'boolean')
})

test('a made-up cookie, the stored hash, or the token as a bearer header gets nowhere', async () => {
  const account = tidal.addAccount()
  const cookie = await signInAs(shared, tidal, account.id)
  assert.equal((await api(shared, `blank_session=${'x'.repeat(43)}`, 'GET', '/me')).json.account, null, 'a made-up cookie')
  assert.equal((await api(shared, `blank_session=${sha(tokenOf(cookie))}`, 'GET', '/me')).json.account, null, 'the stored hash is not a token')
  assert.equal((await api(shared, null, 'GET', '/home', undefined, { Authorization: `Bearer ${tokenOf(cookie)}` })).status, 401, 'a session is a cookie, not a bearer token')
  assert.equal((await api(shared, cookie, 'GET', '/home')).status, 200)
})

test('signing out ends this device only', async () => {
  const account = tidal.addAccount({ username: 'lee' })
  const first = await signInAs(shared, tidal, account.id)
  const second = await signInAs(shared, tidal, account.id)
  assert.notEqual(first, second)
  const out = await api(shared, first, 'POST', '/logout')
  assert.equal(out.status, 200)
  assert.deepEqual(out.json, { ok: true })
  const cleared = out.headers.getSetCookie().find(c => c.startsWith('blank_session='))
  assert.match(cleared, /^blank_session=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0$/)
  assert.equal((await api(shared, first, 'GET', '/me')).json.account, null)
  assert.equal((await api(shared, second, 'GET', '/me')).json.account.username, 'lee')
  const db = await shared.db()
  assert.equal(db.prepare('select count(*) as n from sessions where hash = ?').get(sha(tokenOf(first))).n, 0)
  // Signed out already, or never signed in: still 200, still clears the cookie.
  const again = await api(shared, first, 'POST', '/logout')
  assert.equal(again.status, 200)
  assert.ok(again.headers.getSetCookie().some(c => /^blank_session=;.*Max-Age=0/.test(c)))
  assert.equal((await api(shared, null, 'POST', '/logout')).status, 200)
})

test('signing in again ends the session the browser had, and a planted token is never the new one', async () => {
  const account = tidal.addAccount()
  const old = await signInAs(shared, tidal, account.id)
  const s = await begin(shared)
  const res = await callback(shared, { code: tidal.issueCode(account.id, s.challenge), state: s.state, cookie: `${s.flow}; ${old}` })
  const fresh = sessionLine(res).split(';')[0]
  assert.notEqual(fresh, old)
  assert.equal((await api(shared, old, 'GET', '/me')).json.account, null, 'the earlier session of this browser ended')
  assert.ok((await api(shared, fresh, 'GET', '/me')).json.account)
  // Someone else's planted value (here one nobody ever issued) is not adopted.
  const planted = `blank_session=${crypto.randomBytes(32).toString('base64url')}`
  const s2 = await begin(shared)
  const res2 = await callback(shared, { code: tidal.issueCode(account.id, s2.challenge), state: s2.state, cookie: `${s2.flow}; ${planted}` })
  const fresh2 = sessionLine(res2).split(';')[0]
  assert.notEqual(fresh2, planted)
  assert.equal((await api(shared, planted, 'GET', '/me')).json.account, null)
  assert.ok((await api(shared, fresh2, 'GET', '/me')).json.account)
})

test('another account signing in on the same browser replaces the first', async () => {
  const a = tidal.addAccount({ username: 'ada' })
  const b = tidal.addAccount({ username: 'bo' })
  const first = await signInAs(shared, tidal, a.id)
  const s = await begin(shared)
  const res = await callback(shared, { code: tidal.issueCode(b.id, s.challenge), state: s.state, cookie: `${s.flow}; ${first}` })
  const second = sessionLine(res).split(';')[0]
  assert.equal((await api(shared, second, 'GET', '/me')).json.account.username, 'bo')
  assert.equal((await api(shared, first, 'GET', '/me')).json.account, null)
})

test('signing in again keeps one account and takes the newest name and grant from Tidal', async () => {
  const account = tidal.addAccount({ username: 'kim', displayName: 'Kim' })
  await signInAs(shared, tidal, account.id)
  tidal.accounts.get(account.id).displayName = 'Kimberley'
  const cookie = await signInAs(shared, tidal, account.id)
  const db = await shared.db()
  const rows = db.prepare('select display_name, "grant" from accounts where tidal_id = ?').all(account.id)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].display_name, 'Kimberley')
  assert.equal(rows[0].grant, tidal.grantsOf(account.id).at(-1))
  assert.equal((await api(shared, cookie, 'GET', '/me')).json.account.displayName, 'Kimberley')
})

test('a session slides once a day and runs out after 90 days', async () => {
  const account = tidal.addAccount({ username: 'sam' })
  const cookie = await signInAs(shared, tidal, account.id)
  const db = await shared.db()
  const hash = sha(tokenOf(cookie))
  const age = ms => db.prepare('update sessions set last_seen = ? where hash = ?').run(Date.now() - ms, hash)

  // A session seen a moment ago does not slide: no new cookie.
  assert.equal((await api(shared, cookie, 'GET', '/me')).headers.getSetCookie().length, 0)
  age(89 * DAY)
  const slid = await api(shared, cookie, 'GET', '/me')
  assert.equal(slid.json.account.username, 'sam')
  const renewed = slid.headers.getSetCookie().find(c => c.startsWith('blank_session='))
  assert.ok(renewed.startsWith(`${cookie};`), 'the same token is given a new 90 days')
  assert.match(renewed, /Max-Age=7776000/)
  assert.ok(Date.now() - db.prepare('select last_seen from sessions where hash = ?').get(hash).last_seen < 60_000, 'last seen moved forward')
  assert.equal((await api(shared, cookie, 'GET', '/me')).headers.getSetCookie().length, 0, 'once a day at most')
  // Data routes slide it too.
  age(2 * DAY)
  assert.ok((await api(shared, cookie, 'GET', '/home')).headers.getSetCookie().some(c => c.startsWith(`${cookie};`)))

  age(90 * DAY + 60_000)
  assert.equal((await api(shared, cookie, 'GET', '/me')).json.account, null)
  assert.equal(db.prepare('select count(*) as n from sessions where hash = ?').get(hash).n, 0, 'the old session is dropped')
})

test("an account keeps its newest 50 sessions", async () => {
  const account = tidal.addAccount()
  const db = await shared.db()
  const first = await signInAs(shared, tidal, account.id)
  const id = db.prepare('select id from accounts where tidal_id = ?').get(account.id).id
  // 49 more made long ago, then one more sign-in: the first (oldest) session goes.
  const insert = db.prepare('insert into sessions (hash, account_id, created, last_seen) values (?, ?, ?, ?)')
  db.prepare('update sessions set created = ? where hash = ?').run(Date.now() - 10 * DAY, sha(tokenOf(first)))
  for (let i = 0; i < 49; i++) insert.run(sha(`made-${i}-${account.id}`), id, Date.now() - 5 * DAY + i, Date.now())
  const newest = await signInAs(shared, tidal, account.id)
  assert.equal(db.prepare('select count(*) as n from sessions where account_id = ?').get(id).n, 50)
  assert.equal((await api(shared, first, 'GET', '/me')).json.account, null)
  assert.ok((await api(shared, newest, 'GET', '/me')).json.account)
})

test('a sign-in started before a restart can still be finished', async t => {
  const first = await startBlank({}, { tidal })
  let blank = first
  t.after(() => blank.stop())
  const account = tidal.addAccount()
  const s = await begin(first)
  await first.stop({ keep: true })
  blank = await startBlank({}, { tidal, dir: first.dir })
  assert.ok(givesSession(await callback(blank, { code: tidal.issueCode(account.id, s.challenge), state: s.state, cookie: s.flow })))
})

/* ---------- Cross-site requests ---------- */

test('a cross-site post is refused and changes nothing', async () => {
  const account = tidal.addAccount()
  const cookie = await signInAs(shared, tidal, account.id)
  const evil = await api(shared, cookie, 'POST', '/logout', undefined, { Origin: 'https://evil.test' })
  assert.equal(evil.status, 403)
  assert.deepEqual(evil.json, { error: 'Cross-site request refused.' })
  assert.ok((await api(shared, cookie, 'GET', '/me')).json.account, 'the session is still there')
  const host = new URL(shared.base).host
  assert.equal((await api(shared, cookie, 'POST', '/logout', undefined, { Origin: `http://${host}`, 'Sec-Fetch-Site': 'same-origin' })).status, 200)
})

test('every post, put, patch and delete under /api is checked, and reads are not', async () => {
  const account = tidal.addAccount()
  const cookie = await signInAs(shared, tidal, account.id)
  const host = new URL(shared.base).host
  const refusals = [{ Origin: 'https://evil.test' }, { Origin: 'null' }, { Origin: `https://${host}` }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' },
    { Origin: `http://${host}`, 'Sec-Fetch-Site': 'cross-site' }]
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    for (const route of ['/logout', '/topics', '/topics/1', '/sources/1', '/sittings', '/sittings/1/activity', '/sittings/1/end', '/uploads?kind=pdf', '/preview/sample', '/nothing-here']) {
      for (const headers of refusals) {
        const res = await api(shared, cookie, method, route, {}, headers)
        assert.equal(res.status, 403, `${method} ${route} ${JSON.stringify(headers)}`)
        assert.deepEqual(res.json, { error: 'Cross-site request refused.' })
      }
    }
  }
  // A read with a foreign Origin is not a change; SameSite=Lax and the no-store replies are what guard it.
  assert.equal((await api(shared, cookie, 'GET', '/me', undefined, { Origin: 'https://evil.test', 'Sec-Fetch-Site': 'cross-site' })).status, 200)
  // No Origin at all (a script, not a page) passes this check and meets the rest.
  assert.equal((await api(shared, cookie, 'POST', '/topics', { subjectId: 999999 })).status, 404)
  assert.ok((await api(shared, cookie, 'GET', '/me')).json.account, 'nothing above signed it out')
})

/** One POST with a Host header of our choosing (fetch will not take one). */
function rawPost(blank, route, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${blank.base}${route}`, { method: 'POST', headers }, res => {
      res.resume()
      res.on('end', () => resolve(res.statusCode))
    })
    req.on('error', reject)
    req.end()
  })
}

test('the origin must match in scheme and host: http against https, and a sibling subdomain, fail', async () => {
  const https = { Host: 'blank.example', 'X-Forwarded-Proto': 'https' }
  assert.equal(await rawPost(shared, '/api/logout', { ...https, Origin: 'https://blank.example' }), 200)
  assert.equal(await rawPost(shared, '/api/logout', { ...https, Origin: 'http://blank.example' }), 403, 'http page, https site')
  assert.equal(await rawPost(shared, '/api/logout', { ...https, Origin: 'https://evil.blank.example' }), 403, 'a sibling subdomain')
  assert.equal(await rawPost(shared, '/api/logout', { Host: 'blank.example', Origin: 'https://blank.example' }), 403, 'https page, plain-http request')
  assert.equal(await rawPost(shared, '/api/logout', { Host: 'blank.example', Origin: 'http://blank.example' }), 200)
})

test('routes under /auth that are not the two sign-in steps are not found, and the steps are GET only', async () => {
  for (const route of ['/auth/other', '/auth/', '/auth/start/x']) {
    const res = await fetch(`${shared.base}${route}`, { redirect: 'manual' })
    assert.equal(res.status, 404, route)
  }
  for (const route of ['/auth/start?via=password', '/auth/callback?code=a&state=b']) {
    const res = await fetch(shared.base + route, { method: 'POST', redirect: 'manual' })
    assert.equal(res.status, 405, route)
    assert.equal(res.headers.get('allow'), 'GET')
    assert.equal(setCookies(res).length, 0)
  }
})

test('the server does not call Tidal until someone signs in', async t => {
  const before = tidal.seen.length
  await withBlank(t)
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.equal(tidal.seen.length, before)
})

/* ---------- Whether to offer Google ---------- */

test("auth-options passes on Tidal's answer and asks again only after a while", async t => {
  const fake = await startFakeTidal()
  t.after(() => fake.close())
  fake.google = true
  const blank = await withBlank(t, {}, { tidal: fake })
  const yes = await api(blank, null, 'GET', '/auth-options')
  assert.equal(yes.status, 200)
  assert.deepEqual(yes.json, { google: true })
  fake.google = false
  assert.deepEqual((await api(blank, null, 'GET', '/auth-options')).json, { google: true })
  assert.equal(fake.calls('/api/auth-options'), 1)
  assert.equal(fake.seen.find(r => r.path === '/api/auth-options').headers.authorization, undefined)
})

test("auth-options says no when Tidal can't be reached, answers oddly, or is not set up", async t => {
  for (const fail of ['network', 500]) {
    const fake = await startFakeTidal()
    t.after(() => fake.close())
    fake.google = true
    fake.fail = fail
    const blank = await withBlank(t, {}, { tidal: fake })
    assert.deepEqual((await api(blank, null, 'GET', '/auth-options')).json, { google: false }, String(fail))
  }
  const none = await withBlank(t, { TIDAL_URL: '' })
  assert.deepEqual((await api(none, null, 'GET', '/auth-options')).json, { google: false })
})

/* ---------- The preview's sample sign-in ---------- */

test('the sample sign-in is not there without BLANK_PREVIEW=1, and the old preview sign-in is gone', async t => {
  const res = await api(shared, null, 'POST', '/preview/sample', {})
  assert.equal(res.status, 404)
  assert.equal(cookiesSet(res).blank_session, undefined)
  assert.equal((await api(shared, null, 'POST', '/preview/signin', {})).status, 404)
  const preview = await withBlank(t, { BLANK_PREVIEW: '1' })
  assert.equal((await api(preview, null, 'POST', '/preview/signin', {})).status, 404)
  const db = await shared.db()
  assert.equal(db.prepare('select count(*) as n from accounts where sample = 1').get().n, 0)
})

test('each press of the sample sign-in makes a new sample account with the sample sky, and never calls Tidal', async t => {
  const blank = await withBlank(t, { BLANK_PREVIEW: '1' })
  const before = tidal.seen.length
  const first = await sampleSignIn(blank)
  const me = (await api(blank, first, 'GET', '/me')).json
  assert.equal(me.preview, true)
  assert.match(me.account.id, /^sample-\d+$/)
  assert.equal(me.account.status, 'approved')
  assert.equal(me.account.role, 'user')
  assert.equal((await api(blank, first, 'GET', '/home')).json.stars.length, 28)

  // From the same browser: a new account, and the first session ends.
  const second = await sampleSignIn(blank, first)
  const again = (await api(blank, second, 'GET', '/me')).json
  assert.match(again.account.id, /^sample-\d+$/)
  assert.notEqual(again.account.id, me.account.id)
  assert.equal((await api(blank, first, 'GET', '/me')).json.account, null)
  assert.equal((await api(blank, second, 'GET', '/sky')).json.stars.length, 28)

  // Long after a check would be due, a sample account is still never asked about.
  const db = await blank.db()
  db.prepare('update accounts set checked_at = 0 where sample = 1').run()
  assert.equal((await api(blank, second, 'GET', '/me')).status, 200)
  assert.equal((await api(blank, second, 'GET', '/home')).status, 200)
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.equal(tidal.seen.length, before)
  const rows = db.prepare('select tidal_id, "grant", sample from accounts').all()
  assert.equal(rows.length, 2)
  for (const row of rows) assert.deepEqual([row.tidal_id, row.grant, row.sample], [null, null, 1])
})

test('a sample account is signed out 24 hours after it was made', async t => {
  const blank = await withBlank(t, { BLANK_PREVIEW: '1' })
  const cookie = await sampleSignIn(blank)
  const db = await blank.db()
  db.prepare('update accounts set created = ? where sample = 1').run(Date.now() - DAY + 60_000)
  assert.ok((await api(blank, cookie, 'GET', '/me')).json.account, 'a minute short of a day')
  db.prepare('update accounts set created = ? where sample = 1').run(Date.now() - DAY)
  assert.equal((await api(blank, cookie, 'GET', '/me')).json.account, null)
  assert.equal((await api(blank, cookie, 'GET', '/home')).status, 401)
})

test('a sample session made in the preview does not work once the server runs without it', async t => {
  const first = await startBlank({ BLANK_PREVIEW: '1' }, { tidal })
  let blank = first
  t.after(() => blank.stop())
  const cookie = await sampleSignIn(first)
  await first.stop({ keep: true })
  blank = await startBlank({}, { tidal, dir: first.dir })
  assert.equal((await api(blank, cookie, 'GET', '/me')).json.account, null)
  assert.equal((await api(blank, cookie, 'GET', '/home')).status, 401)
})

test('the sample sign-in allows 5 for each visitor in 15 minutes, an IPv6 visitor counted by their /56', async t => {
  const blank = await withBlank(t, { BLANK_PREVIEW: '1' })
  const press = as => api(blank, null, 'POST', '/preview/sample', {}, { 'cf-connecting-ip': as })
  for (let i = 1; i <= 5; i++) assert.equal((await press('198.51.100.20')).status, 200, `press ${i}`)
  const busy = await press('198.51.100.20')
  assert.equal(busy.status, 429)
  assert.deepEqual(busy.json, { error: 'Too many sample accounts from here. Try again in a few minutes.' })
  assert.equal(cookiesSet(busy).blank_session, undefined)
  assert.equal((await press('198.51.100.21')).status, 200, 'another visitor is not limited')
  // A home line usually has a /56, which holds 256 /64s: the whole /56 is one visitor here.
  for (let i = 1; i <= 5; i++) assert.equal((await press(`2001:db8:5:${(0x100 + i * 0x33).toString(16)}::${i}`)).status, 200, `IPv6 press ${i}`)
  assert.equal((await press('2001:db8:5:1ff:abcd::1')).status, 429, 'another /64 of the same /56 is the same visitor')
  assert.equal((await press('2001:db8:5:200::1')).status, 200, 'the next /56 is another visitor')
  const db = await blank.db()
  assert.equal(db.prepare('select count(*) as n from accounts where sample = 1').get().n, 12)
})

test("across everyone, at most 60 samples are made in an hour, and a press refused as one visitor's uses none of everyone's", async t => {
  const blank = await withBlank(t, { BLANK_PREVIEW: '1' })
  const press = as => api(blank, null, 'POST', '/preview/sample', {}, { 'cf-connecting-ip': as })
  // One visitor uses their 5, and their sixth press is refused as theirs: it does not count against everyone's 60.
  for (let i = 1; i <= 5; i++) assert.equal((await press('198.51.100.30')).status, 200)
  assert.equal((await press('198.51.100.30')).status, 429)
  for (let i = 1; i <= 55; i++) assert.equal((await press(`203.0.113.${i}`)).status, 200, `visitor ${i}`)
  const busy = await press('203.0.113.200')
  assert.equal(busy.status, 503)
  assert.deepEqual(busy.json, { error: 'The sample is busy right now. Try again later.' })
  assert.equal(cookiesSet(busy).blank_session, undefined)
  const db = await blank.db()
  assert.equal(db.prepare('select count(*) as n from accounts where sample = 1').get().n, 60)
})

test('while 100 sample accounts are live there is no room for more', async t => {
  const blank = await withBlank(t, { BLANK_PREVIEW: '1' })
  const press = as => api(blank, null, 'POST', '/preview/sample', {}, { 'cf-connecting-ip': as })
  const db = await blank.db()
  const live = () => db.prepare('select count(*) as n from accounts where sample = 1').get().n
  db.prepare(`with recursive n(i) as (select 1 union all select i + 1 from n where i < 100)
    insert into accounts (sample, username, display_name, status, role, created) select 1, 'sample', 'Sample', 'approved', 'user', ? from n`).run(Date.now())
  assert.equal(live(), 100)
  const full = await press('198.51.100.22')
  assert.equal(full.status, 503)
  assert.deepEqual(full.json, { error: 'The sample is full right now. Try again later.' })
  assert.equal(cookiesSet(full).blank_session, undefined)
  assert.equal(live(), 100)
  db.prepare('delete from accounts where id = (select max(id) from accounts where sample = 1)').run()
  assert.equal((await press('198.51.100.22')).status, 200, 'a refusal for room did not use up the visitor\'s allowance')
})
