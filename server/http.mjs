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

const isBlank = char => char === ' ' || char === '\t'

/**
 * `text` without the spaces and tabs at either end, and nothing else. A JavaScript trim would also drop bytes such as
 * 0xA0 (Node reads header bytes as latin1, so that is U+00A0); a regular expression ending in `[ \t]+$` is tried again
 * from every space of a long run and takes time in the square of its length. Two walks over the ends take neither.
 */
function stripBlanks(text) {
  let from = 0
  let to = text.length
  while (from < to && isBlank(text[from])) from++
  while (to > from && isBlank(text[to - 1])) to--
  return text.slice(from, to)
}

/**
 * The cookies that came with the request, by name (the first of two with one name). A name is read only exactly as it
 * came: only spaces and tabs around a cookie are dropped, and a name that is not a token is skipped. So a cookie another
 * site could plant under a lookalike name, which the browser does not treat as one of ours, can never be read as one of
 * ours. The time taken is in step with the header's length, whatever it holds.
 */
export function cookiesOf(req) {
  const found = new Map()
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const [name, ...rest] = stripBlanks(part).split('=')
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
 * clock. A refused take is not counted, and `room` says whether a take would be allowed without making one (so two limits
 * can both be asked before either is used). The counts live in memory only, so a restart starts them again.
 */
export function rateLimit({ windowMs, max }) {
  const byKey = new Map()
  let sweptAt = null
  return {
    room: (key, now) => (byKey.get(key) ?? []).filter(t => t > now - windowMs).length < max,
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

/**
 * How many requests are being answered at once, by key. `enter(key, most)` takes a place and returns the function that
 * gives it back (once, however often it is called), or null when `most` are taken.
 */
export function inFlight() {
  const taken = new Map()
  return {
    enter(key, most) {
      const n = taken.get(key) ?? 0
      if (n >= most) return null
      taken.set(key, n + 1)
      let left = false
      return () => {
        if (left) return
        left = true
        const rest = taken.get(key) - 1
        if (rest > 0) taken.set(key, rest)
        else taken.delete(key)
      }
    },
  }
}

/**
 * The request's whole body. One past `limit` bytes throws an error with `status` 413; the rest of it is read and let go
 * first, as a refusal sent while the body is still coming would be lost with the connection. One that has not all come
 * within `ms` ends the connection (`status` 408), so bodies that never finish can't be piled up in memory.
 */
export async function bodyOf(req, { limit, ms }) {
  const refusal = (status, message) => Object.assign(new Error(message), { status })
  let chunks = []
  let size = 0
  const late = setTimeout(() => req.destroy(refusal(408, 'That took too long to arrive.')), ms)
  try {
    for await (const c of req) {
      size += c.length
      if (size > limit) chunks = []
      else chunks.push(c)
    }
  } finally {
    clearTimeout(late)
  }
  if (size > limit) throw refusal(413, 'That is too much to send at once.')
  return Buffer.concat(chunks)
}

/**
 * Takes from every limit in `pairs` ([limit, key] each) at `now`, or from none: each is asked for room first, so a take
 * refused by one uses nothing of the others. Returns -1 when all were taken, else the index of the first without room.
 */
export function takeAll(pairs, now) {
  const full = pairs.findIndex(([limit, key]) => !limit.room(key, now))
  if (full !== -1) return full
  for (const [limit, key] of pairs) limit.take(key, now)
  return -1
}
