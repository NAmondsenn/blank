// Signing in through Tidal (section 13.2 of the accounts design), Blank's side.
//
// /auth/start makes a random `state` and a PKCE verifier, keeps both in a short-lived signed cookie, and sends the browser
// to Tidal. /auth/callback gets it back with a one-time code: the state must match the cookie (so a code somebody else
// started cannot be pushed into this browser), the code is swapped with Tidal over the server link together with the
// verifier (so a stolen code is no use alone), and only then does a session start, under a token made for the occasion.
// Every failure lands on /?signin=failed (Tidal out of reach: /?signin=unreachable); the reason is logged, never shown,
// and never holds the code, the state, the verifier or the grant.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { addressOf, cookiesOf, isHttps, rateKey, setCookie } from './http.mjs'
import { SESSION_DAYS, checkedAccount } from './accounts.mjs'

// The cookies' names. Over HTTPS they carry the __Host- prefix, which a browser accepts only from this very host, with
// Secure, Path=/ and no Domain: a page on a sibling subdomain then cannot plant a session or a sign-in of its own here.
// Only those names are read over HTTPS, so a planted cookie under the plain name is never looked at. Plain HTTP (the LAN
// preview, development) cannot use the prefix and keeps the plain names, the flow cookie under /auth only. Whether a
// request came over HTTPS is decided as for Secure (isHttps).
const names = req => (isHttps(req)
  ? { session: '__Host-blank_session', flow: '__Host-blank_flow', flowPath: '/' }
  : { session: 'blank_session', flow: 'blank_flow', flowPath: '/auth' })
const FLOW_MS = 600_000
const SESSION_SECS = SESSION_DAYS * 24 * 60 * 60
const VIAS = new Set(['password', 'google', 'signup'])
// state, verifier, challenge, grant and session token are all 32 bytes in base64url.
const B64_32 = /^[A-Za-z0-9_-]{43}$/
// A code from Tidal is 32 bytes too; anything much longer is not one and is not sent on.
const CODE = /^[A-Za-z0-9_-]{1,200}$/

const b64 = value => Buffer.from(value).toString('base64url')
const mac = (key, payload) => crypto.createHmac('sha256', key).update(payload).digest()

/** Whether two strings of any length are equal, without the time taken showing how much of them matched. */
function sameText(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest()
  const y = crypto.createHash('sha256').update(String(b)).digest()
  return crypto.timingSafeEqual(x, y)
}

/**
 * The key that signs the flow cookie: 32 random bytes in BLANK_DATA/flow-key (mode 0600), made the first time. If the
 * file is damaged a new key is made, which only costs the sign-ins in flight.
 */
export function openFlowKey(dataDir) {
  const file = path.join(dataDir, 'flow-key')
  let existing = null
  try { existing = fs.readFileSync(file) } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  if (existing?.length === 32) return existing
  const key = crypto.randomBytes(32)
  // Written whole under another name and then moved into place, so a crash never leaves half a key.
  const tmp = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`
  try {
    const fd = fs.openSync(tmp, 'w', 0o600)
    try {
      fs.writeFileSync(fd, key)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(tmp, file)
  } catch (err) {
    fs.rmSync(tmp, { force: true })
    throw err
  }
  return key
}

/** The flow cookie's value: base64url(JSON {state, verifier, exp}) + '.' + base64url(HMAC-SHA256(key, that first part)). */
export function flowCookie(key) {
  // The states used already, until their cookies run out, oldest first.
  const spent = new Map()
  return {
    /** Uses the state up, so its cookie carries one sign-in back from Tidal and no more: false when it was used before. */
    spend(state, now) {
      for (const [s, until] of spent) {
        if (until > now) break
        spent.delete(s)
      }
      if (spent.has(state)) return false
      spent.set(state, now + FLOW_MS)
      return true
    },
    make({ state, verifier }, now) {
      const payload = b64(JSON.stringify({ state, verifier, exp: now + FLOW_MS }))
      return `${payload}.${b64(mac(key, payload))}`
    },
    /** The state and verifier, or null when the value is not ours, has been altered, or has run out. */
    read(value, now) {
      if (typeof value !== 'string') return null
      const parts = value.split('.')
      if (parts.length !== 2) return null
      const [payload, given] = parts
      const want = mac(key, payload)
      const got = Buffer.from(given, 'base64url')
      if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null
      try {
        const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
        if (!Number.isFinite(data?.exp) || now >= data.exp) return null
        if (!B64_32.test(data.state) || !B64_32.test(data.verifier)) return null
        return { state: data.state, verifier: data.verifier }
      } catch {
        return null
      }
    },
  }
}

function redirect(res, location, cookies = []) {
  const headers = { Location: location, 'Cache-Control': 'no-store' }
  if (cookies.length) headers['Set-Cookie'] = cookies
  res.writeHead(302, headers)
  res.end()
}

/** GET /auth/start?via=password|google|signup. ctx: { config, flow, limit, now? } */
export function authStart(req, res, ctx) {
  const { config, flow, limit } = ctx
  const now = (ctx.now ?? Date.now)()
  const params = new URL(req.url ?? '/', 'http://blank').searchParams
  const via = params.getAll('via').length === 1 ? params.get('via') : null
  if (!VIAS.has(via) || !config.tidalPublicUrl || !config.appKey) {
    console.log('Sign-in could not start: the way in or the Tidal settings are not usable.')
    return redirect(res, '/?signin=failed')
  }
  if (!limit.take(rateKey(addressOf(req)), now)) {
    console.log('Sign-in starts refused: too many from one address.')
    return redirect(res, '/?signin=failed&reason=busy')
  }
  const state = crypto.randomBytes(32).toString('base64url')
  const verifier = crypto.randomBytes(32).toString('base64url')
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
  const to = `${config.tidalPublicUrl}/connect?app=blank&state=${state}&code_challenge=${challenge}&via=${via}`
  const { flow: flowName, flowPath } = names(req)
  redirect(res, to, [setCookie(req, flowName, flow.make({ state, verifier }, now), { path: flowPath, maxAgeSecs: FLOW_MS / 1000 })])
}

/** The session token in the request's cookie (under this scheme's name only), if it has the shape of one. */
export function sessionToken(req) {
  const token = cookiesOf(req).get(names(req).session)
  return typeof token === 'string' && B64_32.test(token) ? token : null
}

/** The cookie that holds a session, for `maxAgeSecs` from now. */
export const sessionCookie = (req, token, maxAgeSecs = SESSION_SECS) => setCookie(req, names(req).session, token, { path: '/', maxAgeSecs })

/** The cookie that removes this browser's session cookie. */
export const clearSessionCookie = req => setCookie(req, names(req).session, '', { path: '/', maxAgeSecs: 0 })

/**
 * The session behind the request: { account (its row), token, checked }, or null. A session due a longer life has its
 * cookie renewed on this reply. A check with Tidal that is due is started here without waiting for it (`checked`
 * resolves when it is over): the request goes on with what is known, and a refusal from Tidal takes effect from the next.
 */
export function sessionFor(req, res, accounts) {
  const token = sessionToken(req)
  const found = token ? accounts.session(token) : null
  if (!found) return null
  if (found.slide) res.setHeader('Set-Cookie', sessionCookie(req, token))
  return { account: found.account, token, checked: accounts.checkStatus(found.account.id) }
}

/** Waits for a check, but never longer than `ms`: a Tidal that is slow must not hold the page. */
export async function within(promise, ms) {
  let timer
  try {
    await Promise.race([promise, new Promise(resolve => (timer = setTimeout(resolve, ms)))])
  } finally {
    clearTimeout(timer)
  }
}

/** GET /auth/callback?code&state. ctx: { config, flow, callbackLimit, client, accounts, now? } */
export async function authCallback(req, res, ctx) {
  const { config, flow, client, accounts } = ctx
  const now = (ctx.now ?? Date.now)()
  // The flow cookie is single use whatever happens next: the browser drops it, and its state is used up (flow.spend).
  const { flow: flowName, flowPath } = names(req)
  const clear = setCookie(req, flowName, '', { path: flowPath, maxAgeSecs: 0 })
  const fail = why => {
    console.log(`Sign-in failed: ${why}.`)
    redirect(res, '/?signin=failed', [clear])
  }

  const params = new URL(req.url ?? '/', 'http://blank').searchParams
  const code = params.get('code')
  const state = params.get('state')
  const saved = flow.read(cookiesOf(req).get(flowName), now)
  if (!saved) return fail('no valid sign-in was in progress in this browser')
  if (typeof state !== 'string' || !sameText(state, saved.state)) return fail('the state did not match')
  if (typeof code !== 'string' || !CODE.test(code)) return fail('the code was missing or malformed')
  if (!config.tidalUrl || !config.appKey) return fail('Tidal is not set up')
  if (!ctx.callbackLimit.take(rateKey(addressOf(req)), now)) {
    console.log('Sign-in failed: too many from one address.')
    return redirect(res, '/?signin=failed&reason=busy', [clear])
  }
  if (!flow.spend(state, now)) return fail('that sign-in had been used already')

  let reply
  try {
    reply = await client.token(code, saved.verifier)
  } catch (err) {
    console.log(`Sign-in failed: Tidal could not be reached (${err?.name ?? 'error'}).`)
    return redirect(res, '/?signin=unreachable', [clear])
  }
  if (reply.status !== 200) return fail(`Tidal answered ${reply.status}`)
  const account = checkedAccount(reply.body?.account)
  if (!account) return fail('Tidal sent an account that is not usable')
  if (account.status === 'declined') return fail('the account was not approved')
  const grant = reply.body.grant
  if (typeof grant !== 'string' || !B64_32.test(grant)) return fail('Tidal sent a grant that is not usable')

  // A session this browser already has ends here, and the new one gets a token of its own: nothing the browser sent
  // decides the new token.
  let token
  try {
    accounts.endSession(sessionToken(req))
    token = accounts.signedIn({ account, grant })
  } catch (err) {
    return fail(`the session could not be saved (${err?.code ?? err?.message})`)
  }
  redirect(res, '/', [clear, sessionCookie(req, token)])
}

/**
 * Whether Tidal offers Google, for the sign-in card: asked of Tidal at most every 5 minutes, and a call under way is
 * shared, so a crowd is one call. Tidal being down, or answering oddly, means no, and that answer is kept for 30 seconds
 * only, so Google comes back soon after Tidal does. Returns a function that resolves to true or false.
 */
export function googleOffer({ client, enabled }) {
  const KNOWN_MS = 5 * 60_000
  const FAILED_MS = 30_000
  let cache = null
  return function googleOffered() {
    if (!enabled) return Promise.resolve(false)
    if (cache && Date.now() < cache.until) return cache.google
    // Until the call ends the entry never runs out, so a second visitor waits for the same answer.
    const entry = { until: Infinity, google: null }
    entry.google = (async () => {
      let reply = null
      try { reply = await client.authOptions() } catch { /* not reachable */ }
      const known = reply?.status === 200 && typeof reply.body?.google === 'boolean'
      entry.until = Date.now() + (known ? KNOWN_MS : FAILED_MS)
      return known && reply.body.google
    })()
    cache = entry
    return entry.google
  }
}
