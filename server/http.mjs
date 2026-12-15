// Request helpers for signing in: cookies, whether a request came over HTTPS or from this site, the visitor's address,
// and a rate limit. Nothing here knows about accounts.

export const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

/**
 * Who is asking, for rate limits. Behind a Cloudflare Tunnel the visitor's address arrives in cf-connecting-ip. The
 * tunnel runs on this machine, so the header is believed only from a connection made here: anyone else could send any
 * value and so never reach a limit. (A tunnel pointed at this machine's own address connects from that address.)
 */
export function addressOf(req) {
  const peer = req.socket.remoteAddress ?? 'unknown'
  const fromHere = LOOPBACK.has(peer) || peer === req.socket.localAddress
  return String((fromHere && req.headers['cf-connecting-ip']) || peer)
}

/** Whether the request reached the proxy in front of this server over HTTPS. */
export function isHttps(req) {
  return req.headers['x-forwarded-proto'] === 'https' || String(req.headers['cf-visitor'] ?? '').includes('https')
}

/** The cookies that came with the request, by name (the first of two with one name). */
export function cookiesOf(req) {
  const found = new Map()
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const [name, ...rest] = part.trim().split('=')
    if (name && !found.has(name)) found.set(name, rest.join('='))
  }
  return found
}

/**
 * A Set-Cookie value for a cookie that scripts can't read and other sites can't send along, kept for `maxAgeSecs`
 * (0 removes it; left out, it ends with the browser), sent only to addresses under `path`, and only over HTTPS when the
 * site is on HTTPS. There is never a Domain, so only this host gets it back. Remove a cookie with the path it was set with.
 */
export function setCookie(req, name, value, { path = '/', maxAgeSecs } = {}) {
  const age = maxAgeSecs === undefined ? '' : `; Max-Age=${maxAgeSecs}`
  return `${name}=${value}; Path=${path}; HttpOnly; SameSite=Lax${age}${isHttps(req) ? '; Secure' : ''}`
}

/**
 * Whether a browser made this request from this site: the Origin must be this request's scheme and host exactly, so
 * http against https and a sibling subdomain both fail. A request with no Origin is not from a browser page (a script,
 * a test) and passes, since SameSite=Lax already keeps the cookie off cross-site posts. `null`, which a sandboxed frame
 * or a redirect from another site sends, does not.
 */
export function sameOrigin(req) {
  const origin = req.headers.origin
  if (origin === undefined) return true
  const own = `${isHttps(req) ? 'https' : 'http'}://${req.headers.host ?? ''}`.toLowerCase()
  return String(origin).toLowerCase() === own
}

/**
 * At most `max` takes per key in any `windowMs`. Times are passed in as `now` (milliseconds), so nothing here reads the
 * clock. A refused take is not counted. The counts live in memory only, so a restart starts them again.
 */
export function rateLimit({ windowMs, max }) {
  const byKey = new Map()
  let sweptAt = null
  return {
    take(key, now) {
      // Once a window has gone by, forget the keys that have gone quiet, so one that never comes back does not stay for ever.
      if (sweptAt === null) sweptAt = now
      if (now - sweptAt >= windowMs) {
        sweptAt = now
        for (const [k, times] of byKey) if (!times.some(t => t > now - windowMs)) byKey.delete(k)
      }
      const times = (byKey.get(key) ?? []).filter(t => t > now - windowMs)
      if (times.length >= max) {
        byKey.set(key, times)
        return false
      }
      times.push(now)
      byKey.set(key, times)
      return true
    },
  }
}
