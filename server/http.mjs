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

/** The eight 16-bit groups of an IPv6 address (a zone after % dropped, an IPv4 tail as two groups), or null. */
function ipv6Groups(text) {
  const halves = text.split('%')[0].split('::')
  if (halves.length > 2) return null
  const groups = half => (half === '' ? [] : half.split(':').flatMap(g => (/^\d+\.\d+\.\d+\.\d+$/.test(g) ? ['0', '0'] : [g])))
  const head = groups(halves[0])
  const tail = halves.length === 2 ? groups(halves[1]) : []
  const missing = 8 - head.length - tail.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail]
  return all.every(g => /^[0-9a-f]{1,4}$/.test(g)) ? all : null
}

/**
 * What a rate limit counts a visitor by: an IPv4 address as it is, an IPv6 one by its first `bits` bits (64 by default).
 * One home or server is usually given a whole /64, and a home line in the UK usually a /56 (256 /64s), so counting single
 * IPv6 addresses would let one visitor be thousands. Anything that is not an address is used as it is.
 */
export function rateKey(address, bits = 64) {
  const text = String(address).toLowerCase()
  const mapped = text.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) return mapped[1]
  if (!text.includes(':')) return String(address)
  const groups = ipv6Groups(text)
  if (!groups) return String(address)
  // Each 16-bit group keeps its share of the first `bits` bits; the groups after the prefix are left out.
  const kept = groups.slice(0, Math.ceil(bits / 16)).map((g, i) => {
    const drop = Math.max(0, 16 * (i + 1) - bits)
    return ((parseInt(g, 16) >> drop) << drop).toString(16)
  })
  return `${kept.join(':')}::/${bits}`
}

/** Whether the request reached the proxy in front of this server over HTTPS. */
export function isHttps(req) {
  return req.headers['x-forwarded-proto'] === 'https' || String(req.headers['cf-visitor'] ?? '').includes('https')
}

// A cookie name as RFC 6265 allows it: a token, so no spaces, controls, separators or bytes beyond ASCII.
const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

/**
 * The cookies that came with the request, by name (the first of two with one name). A name is read only exactly as it
 * came: only spaces and tabs around a cookie are dropped (a JavaScript trim would also drop bytes such as 0xA0, which
 * Node reads as U+00A0), and a name that is not a token is skipped. So a cookie another site could plant under a
 * lookalike name, which the browser does not treat as one of ours, can never be read as one of ours.
 */
export function cookiesOf(req) {
  const found = new Map()
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const [name, ...rest] = part.replace(/^[ \t]+|[ \t]+$/g, '').split('=')
    if (COOKIE_NAME.test(name) && !found.has(name)) found.set(name, rest.join('='))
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
