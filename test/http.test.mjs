// The cookie, origin, address and rate-limit helpers, without a server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { isHttps, cookiesOf, setCookie, sameOrigin, rateLimit, takeAll, addressOf, rateKey, inFlight, bodyOf } from '../server/http.mjs'
import { quickest } from './testing/timing.mjs'

const req = (headers = {}) => ({ headers })

test('isHttps believes the proxy headers', () => {
  assert.equal(isHttps(req()), false)
  assert.equal(isHttps(req({ 'x-forwarded-proto': 'https' })), true)
  assert.equal(isHttps(req({ 'cf-visitor': '{"scheme":"https"}' })), true)
  assert.equal(isHttps(req({ 'x-forwarded-proto': 'http' })), false)
})

test('cookiesOf reads every cookie, keeping = inside a value, and the first of two with one name', () => {
  const found = cookiesOf(req({ cookie: 'a=1; blank_session=x=y; b=; a=2' }))
  assert.equal(found.get('a'), '1')
  assert.equal(found.get('blank_session'), 'x=y')
  assert.equal(found.get('b'), '')
  assert.equal(cookiesOf(req()).size, 0)
  // Spaces and tabs around a cookie are not part of it.
  assert.equal(cookiesOf(req({ cookie: 'a=1;\t blank_session=v \t' })).get('blank_session'), 'v')
})

test('cookiesOf reads a name only as it is, so a lookalike planted under another name never stands in for one', () => {
  // Node reads header bytes as latin1: a raw 0xA0 before a name arrives as U+00A0, which a JavaScript trim would remove.
  for (const odd of ['\u00a0', '\u000b', '\u000c', '\u0085', '\u00ff', '\u0000']) {
    for (const cookie of [`${odd}__Host-blank_session=planted`, `a=1; ${odd}__Host-blank_session=planted`, `__Host-blank_session${odd}=planted`]) {
      const found = cookiesOf(req({ cookie }))
      assert.equal(found.get('__Host-blank_session'), undefined, JSON.stringify(cookie))
      assert.equal([...found.keys()].some(name => name.includes('blank_session')), false, JSON.stringify(cookie))
    }
  }
  // A planted lookalike first does not hide the real cookie after it.
  assert.equal(cookiesOf(req({ cookie: '\u00a0__Host-blank_session=planted; __Host-blank_session=real' })).get('__Host-blank_session'), 'real')
  // Names that are not RFC 6265 tokens are skipped; the ones that are, are read.
  for (const name of ['', 'a b', 'a(b', 'a/b', 'a"b', 'a@b', 'a[b', 'a{b', 'a:b', 'a\\b', 'a?b', 'café']) {
    assert.equal(cookiesOf(req({ cookie: `${name}=v` })).size, 0, JSON.stringify(name))
  }
  for (const name of ['__Host-blank_flow', "a!#$%&'*+-.^_`|~1"]) assert.equal(cookiesOf(req({ cookie: `${name}=v` })).get(name), 'v', name)
})

test('setCookie is HttpOnly and SameSite=Lax, Secure only over HTTPS, and never has a Domain', () => {
  const plain = setCookie(req(), 'blank_session', 'v', { path: '/', maxAgeSecs: 60 })
  assert.equal(plain, 'blank_session=v; Path=/; HttpOnly; SameSite=Lax; Max-Age=60')
  const secure = setCookie(req({ 'x-forwarded-proto': 'https' }), 'blank_flow', 'v', { path: '/auth', maxAgeSecs: 600 })
  assert.equal(secure, 'blank_flow=v; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=600; Secure')
  assert.equal(setCookie(req(), 'a', 'b', {}), 'a=b; Path=/; HttpOnly; SameSite=Lax')
})

test('sameOrigin lets no Origin through and refuses another host or null', () => {
  assert.equal(sameOrigin(req({ host: 'blank.example' })), true)
  assert.equal(sameOrigin(req({ host: 'blank.example', origin: 'http://blank.example' })), true)
  assert.equal(sameOrigin(req({ host: 'blank.example', origin: 'https://evil.example' })), false)
  assert.equal(sameOrigin(req({ host: 'blank.example', origin: 'null' })), false)
})

test('sameOrigin compares the scheme as well as the host', () => {
  const secure = { host: 'blank.example', 'x-forwarded-proto': 'https' }
  assert.equal(sameOrigin(req({ ...secure, origin: 'https://blank.example' })), true)
  assert.equal(sameOrigin(req({ ...secure, origin: 'HTTPS://Blank.Example' })), true, 'case does not matter')
  assert.equal(sameOrigin(req({ ...secure, origin: 'http://blank.example' })), false, 'http page against an https site')
  assert.equal(sameOrigin(req({ host: 'blank.example', origin: 'https://blank.example' })), false, 'https page against a plain-http request')
  assert.equal(sameOrigin(req({ host: 'blank.example', 'cf-visitor': '{"scheme":"https"}', origin: 'https://blank.example' })), true)
})

test('sameOrigin refuses a sibling subdomain, a longer name and another port', () => {
  const secure = { host: 'blank.example', 'x-forwarded-proto': 'https' }
  assert.equal(sameOrigin(req({ ...secure, origin: 'https://evil.blank.example' })), false)
  assert.equal(sameOrigin(req({ ...secure, origin: 'https://blank.example.evil.test' })), false)
  assert.equal(sameOrigin(req({ ...secure, origin: 'https://other.example' })), false)
  assert.equal(sameOrigin(req({ host: 'localhost:8795', origin: 'http://localhost:9999' })), false)
  assert.equal(sameOrigin(req({ host: 'localhost:8795', origin: 'http://localhost:8795' })), true)
  assert.equal(sameOrigin(req({ ...secure, origin: 'https://blank.example/' })), false, 'an Origin never has a path')
  assert.equal(sameOrigin(req({ origin: 'http://blank.example' })), false, 'no Host to match')
  assert.equal(sameOrigin(req({ ...secure, origin: '' })), false)
})

test('cookiesOf takes time in step with the header: long runs of spaces, tabs or name characters parse at once', () => {
  // A strip that retried a run of spaces from every position took about 0.24 s on the first of these, holding the server.
  for (const cookie of [
    `x${' '.repeat(16_000)}x`,
    `x${'\t'.repeat(16_000)}x`,
    `a=1; x${' \t'.repeat(8_000)}=y; b=2`,
    `${'a'.repeat(16_000)} `,
    `${'a'.repeat(16_000)}\u00a0=1`,
    `${'; '.repeat(8_000)}a=1`,
  ]) {
    const took = quickest(() => cookiesOf(req({ cookie })))
    assert.ok(took < 50, `${JSON.stringify(cookie.slice(0, 12))}... took ${took.toFixed(1)} ms`)
  }
  // And the strip is still the exact one: the spaces inside are kept, so that name is not a token and is skipped.
  assert.deepEqual([...cookiesOf(req({ cookie: `a=1; x${' '.repeat(10)}x=2; b=3` }))], [['a', '1'], ['b', '3']])
})

test('rateLimit allows max takes per key in a window, then again after it', () => {
  const limit = rateLimit({ windowMs: 1000, max: 2 })
  assert.equal(limit.take('a', 0), true)
  assert.equal(limit.take('a', 10), true)
  assert.equal(limit.take('a', 20), false)
  assert.equal(limit.take('b', 20), true)
  assert.equal(limit.take('a', 1005), true)
  assert.equal(limit.take('a', 1006), false)
})

test('rateLimit can say whether there is room without using any', () => {
  const limit = rateLimit({ windowMs: 1000, max: 2 })
  for (let i = 0; i < 5; i++) assert.equal(limit.room('a', 0), true)
  assert.equal(limit.take('a', 0), true)
  assert.equal(limit.take('a', 1), true, 'asking used nothing')
  assert.equal(limit.room('a', 2), false)
  assert.equal(limit.room('b', 2), true)
  assert.equal(limit.room('a', 1001), true, 'the first take has left the window')
})

// The sample sign-in takes from two limits this way: each visitor's 5 in 15 minutes, and everyone's 60 in an hour.
test("takeAll takes from every limit or from none: a sample press refused as busy uses none of the visitor's 5", () => {
  const MINUTE = 60_000
  const visitor = rateLimit({ windowMs: 15 * MINUTE, max: 5 })
  const everyone = rateLimit({ windowMs: 60 * MINUTE, max: 60 })
  const press = (who, at) => takeAll([[visitor, who], [everyone, 'everyone']], at)
  for (let i = 0; i < 60; i++) assert.equal(press(`visitor ${i}`, 0), -1)
  // Everyone's 60 are used: a new visitor's presses are refused by the second limit, the one for everyone...
  for (let i = 0; i < 8; i++) assert.equal(press('late', 59 * MINUTE), 1)
  // ...and took nothing from their own: once the hour is up, all 5 of theirs are there, though those 8 were a minute ago.
  for (let i = 0; i < 5; i++) assert.equal(press('late', 60 * MINUTE), -1, `press ${i + 1}`)
  assert.equal(press('late', 60 * MINUTE), 0, 'the sixth is refused as theirs')
  // And the other way round: refused as theirs, a press takes nothing from everyone's.
  for (let i = 0; i < 10; i++) press('late', 61 * MINUTE)
  for (let i = 0; i < 55; i++) assert.equal(press(`more ${i}`, 61 * MINUTE), -1, `visitor ${i}`)
  assert.equal(press('one more', 61 * MINUTE), 1)
})

/** A request as addressOf sees it: the peer, this server's own address on that connection, and the headers. */
const from = (peer, headers = {}, local = '10.0.0.5') => ({ socket: { remoteAddress: peer, localAddress: local }, headers })

test('addressOf believes cf-connecting-ip from a loopback peer only', () => {
  for (const peer of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
    assert.equal(addressOf(from(peer, { 'cf-connecting-ip': '198.51.100.7' })), '198.51.100.7', peer)
  }
  assert.equal(addressOf(from('127.0.0.1')), '127.0.0.1', 'no header: the peer')
})

test('addressOf ignores the header from any other peer, so a new value each try does not dodge the limit', () => {
  for (const peer of ['10.0.0.9', '127.0.0.2', '198.51.100.1', '2001:db8::1', 'unknown']) {
    assert.equal(addressOf(from(peer, { 'cf-connecting-ip': '203.0.113.1' })), peer, peer)
    assert.equal(addressOf(from(peer, { 'cf-connecting-ip': '203.0.113.2' })), peer, peer)
  }
  assert.equal(addressOf({ socket: {}, headers: { 'cf-connecting-ip': '203.0.113.1' } }), 'unknown', 'no peer at all')
})

test("addressOf believes a tunnel on this machine that reaches the server by the machine's own address", () => {
  assert.equal(addressOf(from('10.0.0.5', { 'cf-connecting-ip': '198.51.100.7' }, '10.0.0.5')), '198.51.100.7')
  assert.equal(addressOf(from('10.0.0.6', { 'cf-connecting-ip': '198.51.100.7' }, '10.0.0.5')), '10.0.0.6', 'another machine on the same network is not this one')
})

test('rateKey counts an IPv6 visitor by their /64, and an IPv4 one by the address', () => {
  assert.equal(rateKey('198.51.100.7'), '198.51.100.7')
  assert.equal(rateKey('::ffff:198.51.100.7'), '198.51.100.7', 'an IPv4 address written as IPv6 is the IPv4 one')
  const home = rateKey('2001:db8:1:2:3:4:5:6')
  for (const same of ['2001:db8:1:2::9', '2001:0db8:0001:0002:ffff:ffff:ffff:ffff', '2001:DB8:1:2::', '2001:db8:1:2:0:0:0:1', '2001:db8:1:2::192.0.2.1']) {
    assert.equal(rateKey(same), home, same)
  }
  for (const other of ['2001:db8:1:3::1', '2001:db8::1', '2001:db8:2:2::1', '2001:db8:1:2']) assert.notEqual(rateKey(other), home, other)
  assert.equal(rateKey('2001:db8::1'), rateKey('2001:db8:0:0:ffff::'))
  assert.equal(rateKey('fe80::1%eth0'), rateKey('fe80::2'), 'a zone is not part of the address')
  assert.equal(rateKey('::1'), rateKey('::2'))
  // Anything that is not an address is counted as it is.
  for (const odd of ['unknown', '1:2:3:4:5:6:7:8:9', '2001:db8:::1', 'g::1', '']) assert.equal(rateKey(odd), odd, odd)
})

test('rateKey can count an IPv6 visitor by their /56 instead, the usual size of a home line', () => {
  const line = rateKey('2001:db8:7:100::1', 56)
  for (const same of ['2001:db8:7:1ff::1', '2001:db8:7:180:ffff::', '2001:db8:7:100:1:2:3:4']) assert.equal(rateKey(same, 56), line, same)
  for (const other of ['2001:db8:7:200::1', '2001:db8:7:ff::1', '2001:db8:8:100::1']) assert.notEqual(rateKey(other, 56), line, other)
  // Each /64 of the line is still its own visitor at /64, and IPv4 does not change.
  assert.notEqual(rateKey('2001:db8:7:100::1'), rateKey('2001:db8:7:1ff::1'))
  assert.equal(rateKey('198.51.100.7', 56), '198.51.100.7')
  assert.equal(rateKey('::ffff:198.51.100.7', 56), '198.51.100.7')
  assert.equal(rateKey('unknown', 56), 'unknown')
})

test('inFlight gives out so many places by key, and each back once', () => {
  const places = inFlight()
  const first = places.enter('a', 2)
  const second = places.enter('a', 2)
  assert.equal(places.enter('a', 2), null)
  assert.ok(places.enter('b', 2), 'another key has its own')
  first()
  first() // a second call gives nothing more back
  assert.ok(places.enter('a', 2))
  assert.equal(places.enter('a', 2), null)
  second()
  assert.ok(places.enter('a', 2))
})

test('bodyOf reads a body whole, refuses one that is too long, and ends one that never finishes', async () => {
  const sent = (...chunks) => {
    const stream = new PassThrough()
    for (const c of chunks) stream.write(c)
    return stream
  }
  const whole = sent('ab', 'cd')
  whole.end()
  assert.equal((await bodyOf(whole, { limit: 4, ms: 1000 })).toString(), 'abcd')
  const long = sent('ab', 'cd', 'e', 'fgh')
  long.end()
  await assert.rejects(bodyOf(long, { limit: 4, ms: 1000 }), e => e.status === 413)
  assert.ok(long.readableEnded, 'read to its end, so the refusal can be sent')
  const slow = sent('ab')
  await assert.rejects(bodyOf(slow, { limit: 4, ms: 30 }), e => e.status === 408)
  assert.ok(slow.destroyed, 'the connection is ended')
})
