// What the server sends besides the API's JSON: uploaded files, the built page, and the headers on every reply. A file
// that can't be read, or a reader that goes away part-way, never takes the server down or keeps a file open; an address
// can't reach past the build folder; and an /api address never gets the page.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { startFakeTidal } from './testing/fake-tidal.mjs'
import { startBlank, sampleSignIn, api } from './testing/rig.mjs'
import './testing/warnings.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const PAGE = '<!doctype html><title>Blank</title>'
let tidal
let blank
let cookie
let sampleId

before(async () => {
  tidal = await startFakeTidal()
  blank = await startBlank({ BLANK_PREVIEW: '1' }, { tidal })
  fs.writeFileSync(path.join(blank.dir, 'dist', 'index.html'), PAGE)
  cookie = await sampleSignIn(blank)
  sampleId = (await blank.db()).prepare('select id from accounts where sample = 1 order by id desc limit 1').get().id
})

after(async () => {
  await blank?.stop()
  await tidal?.close()
})

const own = (ext, n = 'a') => `${sampleId}-${n.repeat(24)}${ext}`
const openFiles = () => fs.readdirSync(`/proc/${blank.pid}/fd`).length
const alive = async () => (await api(blank, null, 'GET', '/me')).status === 200

/** A GET that hangs up as soon as the first bytes arrive, as a reader leaving a long download does. */
function abandon(url, headers = {}) {
  return new Promise(resolve => {
    const req = http.get(url, { headers }, res => {
      res.once('data', () => {
        req.destroy()
        resolve(res.statusCode)
      })
      res.on('end', () => resolve(res.statusCode))
    })
    req.on('error', () => resolve(null))
  })
}

test('a file that is gone or unreadable when it is opened gives a 404 or an error sentence, and the server stays up', async () => {
  // In the file's place, something that is there but can't be read as one: the server must not fall over reading it.
  const dir = own('.pdf', 'b')
  fs.mkdirSync(path.join(blank.filesDir, dir))
  const res = await api(blank, cookie, 'GET', `/files/${dir}`)
  assert.equal(res.status, 404)
  assert.deepEqual(res.json, { error: 'Not found.' })
  assert.ok(await alive(), 'the server is still up')
  assert.equal((await api(blank, cookie, 'GET', `/files/${own('.pdf', 'c')}`)).status, 404, 'a removed file is a 404')

  if (process.getuid?.() !== 0) {
    const locked = own('.jpg', 'd')
    fs.writeFileSync(path.join(blank.filesDir, locked), Buffer.from([0xff, 0xd8, 0xff, 0xe0]), { mode: 0o000 })
    const refused = await api(blank, cookie, 'GET', `/files/${locked}`)
    assert.equal(refused.status, 500)
    assert.deepEqual(refused.json, { error: 'Something went wrong.' })
    const page = path.join(blank.dir, 'dist', 'locked.js')
    fs.writeFileSync(page, 'x', { mode: 0o000 })
    assert.equal((await fetch(`${blank.base}/locked.js`)).status, 500)
    assert.ok(await alive(), 'the server is still up')
  }
})

test('a reader who goes away part-way leaves no file open, for uploads and the page alike', async () => {
  const big = Buffer.alloc(16 * 1024 * 1024, 'x')
  const file = own('.pdf', 'e')
  fs.writeFileSync(path.join(blank.filesDir, file), big)
  fs.mkdirSync(path.join(blank.dir, 'dist', 'assets'), { recursive: true })
  fs.writeFileSync(path.join(blank.dir, 'dist', 'assets', 'big.js'), big)
  await sleep(200)
  const before = openFiles()
  for (let i = 0; i < 10; i++) {
    assert.equal(await abandon(`${blank.base}/api/files/${file}`, { Cookie: cookie }), 200)
    assert.equal(await abandon(`${blank.base}/assets/big.js`), 200)
  }
  await sleep(500)
  const grown = openFiles() - before
  assert.ok(grown < 5, `${grown} more files are open after 20 abandoned downloads`)
  assert.ok(await alive())
})

test('an address that reaches past the build folder, cannot be decoded or holds a NUL is refused; an /api one never gets the page', async () => {
  // A folder beside the build whose name starts with the build folder's.
  const beside = path.join(blank.dir, 'dist-old')
  fs.mkdirSync(beside, { recursive: true })
  fs.writeFileSync(path.join(beside, 'secret.txt'), 'not for visitors')
  const tricked = await fetch(`${blank.base}/..%2fdist-old%2fsecret.txt`)
  assert.notEqual(await tricked.text(), 'not for visitors')
  assert.equal(tricked.status, 404)

  for (const address of ['/%E0', '/topic/%E0%A4%A', '/%00', '/a%00.js', '//', '//x:99999999/']) {
    const res = await fetch(blank.base + address)
    assert.equal(res.status, 400, address)
    assert.deepEqual(await res.json(), { error: 'That address could not be read.' }, address)
  }
  assert.ok(await alive())

  for (const address of ['/api', '/api%2Fhome', '/api%2fme']) {
    const res = await fetch(blank.base + address)
    assert.equal(res.status, 404, address)
    assert.match(res.headers.get('content-type'), /^application\/json/, address)
    assert.deepEqual(await res.json(), { error: 'Not found.' }, address)
  }
  // A page's address still gets the page.
  const page = await fetch(`${blank.base}/topic/12`)
  assert.equal(page.status, 200)
  assert.equal(await page.text(), PAGE)
})

test('every kind of reply carries the security headers, frames are refused, and HSTS is sent over HTTPS only', async () => {
  const photo = own('.jpg', 'f')
  fs.writeFileSync(path.join(blank.filesDir, photo), Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
  const replies = {
    json: await fetch(`${blank.base}/api/me`),
    page: await fetch(`${blank.base}/`),
    file: await fetch(`${blank.base}/api/files/${photo}`, { headers: { Cookie: cookie } }),
    redirect: await fetch(`${blank.base}/auth/start?via=password`, { redirect: 'manual', headers: { 'cf-connecting-ip': '198.18.7.7' } }),
    'API error': await fetch(`${blank.base}/api/nothing-here`),
    'page error': await fetch(`${blank.base}/%E0`),
    'method refused': await fetch(`${blank.base}/`, { method: 'POST' }),
  }
  assert.equal(replies.file.status, 200)
  assert.equal(replies.redirect.status, 302)
  for (const [kind, res] of Object.entries(replies)) {
    assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'self'.*frame-ancestors 'none'/, kind)
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', kind)
    assert.equal(res.headers.get('referrer-policy'), 'same-origin', kind)
    assert.equal(res.headers.get('x-frame-options'), 'DENY', kind)
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin', kind)
    assert.equal(res.headers.get('cross-origin-resource-policy'), ['json', 'file', 'API error'].includes(kind) ? 'same-origin' : null, kind)
    assert.equal(res.headers.get('strict-transport-security'), null, `${kind}: no HSTS over plain HTTP`)
  }
  const overHttps = await fetch(`${blank.base}/api/me`, { headers: { 'X-Forwarded-Proto': 'https' } })
  assert.equal(overHttps.headers.get('strict-transport-security'), 'max-age=31536000')
  const viaCloudflare = await fetch(`${blank.base}/`, { headers: { 'cf-visitor': '{"scheme":"https"}' } })
  assert.equal(viaCloudflare.headers.get('strict-transport-security'), 'max-age=31536000')
})

test("signing out tells the browser to clear what it cached, and photos of the user's pages are never kept (PDFs are)", async () => {
  const photo = own('.jpg', '0')
  const pdf = own('.pdf', '1')
  fs.writeFileSync(path.join(blank.filesDir, photo), Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
  fs.writeFileSync(path.join(blank.filesDir, pdf), '%PDF-1.4')
  const p = await fetch(`${blank.base}/api/files/${photo}`, { headers: { Cookie: cookie } })
  assert.equal(p.headers.get('cache-control'), 'no-store')
  assert.equal(p.headers.get('content-type'), 'image/jpeg')
  assert.equal(p.headers.get('content-length'), '4')
  const d = await fetch(`${blank.base}/api/files/${pdf}`, { headers: { Cookie: cookie } })
  assert.equal(d.headers.get('cache-control'), 'private, max-age=31536000, immutable')
  assert.equal(await d.text(), '%PDF-1.4')

  const someone = await sampleSignIn(blank)
  const out = await api(blank, someone, 'POST', '/logout', {})
  assert.equal(out.status, 200)
  assert.equal(out.headers.get('clear-site-data'), '"cache"')
})

test('the PDF reader the page ships builds no code from strings, so the policy refusing eval costs it nothing', () => {
  // PDF.js 6 dropped isEvalSupported along with the font path it guarded, so the option can't be set; this
  // pins the reason it isn't needed, for the two files src/lib/pdf.ts loads, should a later PDF.js bring one back.
  for (const file of ['pdf.mjs', 'pdf.worker.min.mjs']) {
    const code = fs.readFileSync(path.join(import.meta.dirname, '..', 'node_modules', 'pdfjs-dist', 'legacy', 'build', file), 'utf8')
    assert.equal(code.match(/\beval\s*\(|new\s+Function\s*\(|isEvalSupported/g), null, file)
  }
})
