// Room for uploaded files: each account's limit (1 GB, a sample 10 MB and 200 files, the admin none) and the free-disk guard (under
// 1 GB free, nobody but the admin adds files). Units with small limits and a made-up disk, then the upload route on the
// real server with the limits set small.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { startFakeTidal } from './testing/fake-tidal.mjs'
import { ADMIN_ID, startBlank, signInAs, sampleSignIn, api } from './testing/rig.mjs'
import { newFileName } from '../server/accounts.mjs'
import { openDb } from '../server/db.mjs'
import { openStorage, describeSize } from '../server/storage.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const GB = 1024 ** 3
const MB = 1024 ** 2
const USER = { id: 1, sample: 0, tidal_id: '6a3e2b2c-1d4e-4f5a-8b6c-7d8e9f0a1b2c' }
const SAMPLE = { id: 2, sample: 1, tidal_id: null }
const ADMIN = { id: 3, sample: 0, tidal_id: ADMIN_ID }

// What the code under test logs, collected for each test instead of printed.
function logs(t) {
  const lines = []
  const { log, error } = console
  console.log = (...args) => lines.push(args.join(' '))
  console.error = (...args) => lines.push(args.join(' '))
  t.after(() => Object.assign(console, { log, error }))
  return lines
}

/** A files folder, a made-up disk with `free` bytes, and storage over them with small limits unless others are given. */
function setup(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blank-storage-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const filesDir = path.join(dir, 'files')
  fs.mkdirSync(filesDir)
  const disk = { free: 10 * GB, asked: [] }
  const statfs = folder => {
    disk.asked.push(folder)
    return { bavail: disk.free, bsize: 1 }
  }
  const storage = openStorage({ filesDir, dataDir: dir, adminId: ADMIN_ID, userLimit: 100, sampleLimit: 40, minFree: 1000, statfs, ...options })
  const write = (accountId, bytes) => fs.writeFileSync(path.join(filesDir, newFileName(accountId, '.pdf')), Buffer.alloc(bytes))
  return { dir, filesDir, disk, storage, write }
}

const MAKE_ROOM = 'Remove a PDF or a topic with photos to make room.'
const ROOM = `There isn't room for this in your 100 bytes for files. ${MAKE_ROOM}`
// A sample's room holds its rows as well as its files, and a note can't be removed.
const SAMPLE_FULL = size => `There isn't room for this in the sample's ${size}. Remove a topic or a PDF to make room.`
const SHORT = "The server is short of space, so new files can't be added right now."
const OTHER = { id: 4, sample: 0, tidal_id: '0b7c6d5e-4f3a-4b2c-9d1e-0f1a2b3c4d5e' }

test('sizes are said the way a person reads them', () => {
  assert.equal(describeSize(GB), '1 GB')
  assert.equal(describeSize(25 * MB), '25 MB')
  assert.equal(describeSize(1.5 * GB), '1.5 GB')
  assert.equal(describeSize(1536), '1.5 KB')
  assert.equal(describeSize(100), '100 bytes')
})

test("an account's files may add up to its limit, counting uploads under way, and no further", t => {
  const { storage, write } = setup(t)
  write(USER.id, 60)
  write(9, 500) // another account's file does not count
  const held = storage.reserve(USER, 40)
  assert.equal(held.refused, undefined)
  assert.deepEqual(storage.reserve(USER, 1), { status: 507, refused: ROOM }, 'the 40 under way count')
  held.release()
  held.release() // a second release gives nothing back twice
  assert.equal(storage.reserve(USER, 41).refused, ROOM)
  const again = storage.reserve(USER, 40)
  assert.equal(again.refused, undefined)
  again.release()
  write(USER.id, 40)
  assert.equal(storage.reserve(USER, 1).refused, ROOM)
})

test('a sample account has the smaller limit, and the admin has none', t => {
  const { storage, write } = setup(t)
  assert.equal(storage.reserve(SAMPLE, 41).refused, SAMPLE_FULL('40 bytes'))
  assert.equal(storage.reserve(SAMPLE, 40).refused, undefined)
  write(ADMIN.id, 10_000)
  assert.equal(storage.reserve(ADMIN, 10 * GB).refused, undefined)
})

test('the limits are 1 GB for an account and 10 MB for a sample unless given', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blank-storage-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const storage = openStorage({ filesDir: dir, dataDir: dir, adminId: ADMIN_ID, statfs: () => ({ bavail: 100 * GB, bsize: 1 }) })
  assert.equal(storage.reserve(USER, GB + 1).refused, `There isn't room for this in your 1 GB for files. ${MAKE_ROOM}`)
  assert.equal(storage.reserve(SAMPLE, 10 * MB + 1).refused, SAMPLE_FULL('10 MB'))
  assert.equal(storage.reserve(USER, GB).refused, undefined)
})

test("a sample keeps up to 200 files, so tiny ones can't fill the folder; an account's are bounded by their bytes only", t => {
  const { storage, write } = setup(t, { sampleLimit: MB, userLimit: MB })
  for (let i = 0; i < 199; i++) { write(SAMPLE.id, 5); write(USER.id, 5) }
  const last = storage.reserve(SAMPLE, 5)
  assert.equal(last.refused, undefined, 'the 200th')
  last.release()
  write(SAMPLE.id, 5)
  write(USER.id, 5)
  assert.deepEqual(storage.reserve(SAMPLE, 5), { status: 507, refused: 'The sample can keep up to 200 files. Remove a topic or a PDF to make room.' })
  assert.equal(storage.reserve(USER, 5).refused, undefined)
})

test('with under the minimum free on the disk the files go to, nobody but the admin adds files', t => {
  const { filesDir, disk, storage } = setup(t)
  // The minimum is 1000: a byte more would leave 999.
  disk.free = 1000
  const short = { status: 507, refused: SHORT }
  assert.deepEqual(storage.reserve(USER, 1), short)
  assert.deepEqual(storage.reserve(SAMPLE, 1), short)
  const admin = storage.reserve(ADMIN, 1)
  assert.equal(admin.refused, undefined)
  admin.release()
  disk.free = 1001
  assert.equal(storage.reserve(USER, 1).refused, undefined, 'exactly the minimum left is enough')
  assert.ok(disk.asked.length > 0 && disk.asked.every(folder => folder === filesDir), 'the folder uploads land in is the one asked about')
})

test('what is still arriving counts against the disk, from any account (the admin\'s too), and so does this upload', t => {
  const { disk, storage } = setup(t)
  disk.free = 1100 // just over the minimum of 1000
  const a = storage.reserve(USER, 60)
  assert.equal(a.refused, undefined, '1100 - 60 leaves 1040')
  assert.deepEqual(storage.reserve(OTHER, 60), { status: 507, refused: SHORT }, 'with the 60 arriving, 60 more would leave 980')
  const b = storage.reserve(OTHER, 40)
  assert.equal(b.refused, undefined, 'exactly the minimum left is enough')
  const admin = storage.reserve(ADMIN, 500)
  assert.equal(admin.refused, undefined, 'the admin is never refused')
  assert.equal(storage.reserve(SAMPLE, 1).refused, SHORT, "but what is being sent counts for everyone else")
  for (const held of [a, b, admin]) held.release()
  assert.equal(storage.reserve(SAMPLE, 1).refused, undefined)
  disk.free = 1050
  assert.equal(storage.reserve(USER, 60).refused, SHORT, 'one upload alone can take the disk under the minimum')
})

test("a disk whose free space can't be read counts as roomy, and says so once", t => {
  const lines = logs(t)
  const { storage } = setup(t, { statfs: () => { throw Object.assign(new Error('not supported'), { code: 'ENOSYS' }) } })
  assert.equal(storage.reserve(USER, 1).refused, undefined)
  assert.equal(storage.reserve(USER, 1).refused, undefined)
  assert.equal(lines.length, 1)
  assert.match(lines[0], /free space/)
})

/* ---------- The upload route ---------- */

// What a PDF and a JPEG start with: an upload is what its first bytes say it is.
const START = { pdf: Buffer.from('%PDF-'), photo: Buffer.from([0xff, 0xd8, 0xff]) }

/** An upload of `bytes` bytes of the kind, starting as that kind does. */
async function upload(blank, cookie, bytes, kind = 'pdf') {
  const res = await fetch(`${blank.base}/api/uploads?kind=${kind}`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': kind === 'pdf' ? 'application/pdf' : 'image/jpeg' },
    body: Buffer.concat([START[kind], Buffer.alloc(bytes - START[kind].length, 'x')]),
  })
  return { status: res.status, json: await res.json() }
}

test('an upload is typed by its first bytes: anything that does not start as a PDF or a JPEG does is refused with a sentence, and nothing is kept', async t => {
  const blank = await startBlank({ BLANK_PREVIEW: '1' })
  t.after(() => blank.stop())
  const cookie = await sampleSignIn(blank)
  const send = (kind, body) => fetch(`${blank.base}/api/uploads?kind=${kind}`, {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': kind === 'pdf' ? 'application/pdf' : 'image/jpeg' }, body,
  })
  const NOT_PDF = { error: "That file isn't a PDF." }
  const NOT_JPEG = { error: "That photo isn't a JPEG." }
  for (const [kind, body, said] of [
    ['pdf', '<html><script>alert(1)</script></html>', NOT_PDF],
    ['pdf', '%PD', NOT_PDF],
    ['pdf', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), NOT_PDF],
    ['photo', 'GIF89a and the rest', NOT_JPEG],
    ['photo', '%PDF-1.7', NOT_JPEG],
  ]) {
    const res = await send(kind, body)
    assert.equal(res.status, 415, String(body))
    assert.deepEqual(await res.json(), said, String(body))
  }
  assert.deepEqual(fs.readdirSync(blank.filesDir), [])
  assert.equal((await send('pdf', '%PDF-1.7\nthe slides')).status, 201)
  assert.equal((await send('photo', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]))).status, 201)
  assert.equal(fs.readdirSync(blank.filesDir).length, 2)
})

test('an upload arrives under a .part name and takes its own only once it is whole; one cut short leaves nothing', async t => {
  const blank = await startBlank({ BLANK_PREVIEW: '1' })
  t.after(() => blank.stop())
  const cookie = await sampleSignIn(blank)
  const body = Buffer.concat([START.pdf, Buffer.alloc(4000, 'x')])
  const begin = () => {
    const req = http.request(`${blank.base}/api/uploads?kind=pdf`, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/pdf', 'Content-Length': body.length },
    })
    const reply = new Promise(resolve => {
      req.on('response', res => {
        let text = ''
        res.on('data', d => (text += d))
        res.on('end', () => resolve({ status: res.statusCode, text }))
      })
      req.on('error', () => resolve(null))
    })
    req.write(body.subarray(0, 100))
    return { req, reply }
  }
  const arrived = async n => {
    let names = []
    for (let i = 0; i < 100 && names.length < n; i++) {
      await sleep(20)
      names = fs.readdirSync(blank.filesDir)
    }
    return names
  }

  const whole = begin()
  const names = await arrived(1)
  assert.equal(names.length, 1)
  assert.match(names[0], /^\d+-[a-f0-9]{24}\.pdf\.part$/)
  whole.req.end(body.subarray(100))
  const { status, text } = await whole.reply
  assert.equal(status, 201)
  assert.deepEqual(fs.readdirSync(blank.filesDir), [JSON.parse(text).file])

  const cut = begin()
  assert.equal((await arrived(2)).length, 2)
  cut.req.destroy()
  for (let i = 0; i < 100 && fs.readdirSync(blank.filesDir).length > 1; i++) await sleep(20)
  assert.deepEqual(fs.readdirSync(blank.filesDir), [JSON.parse(text).file])
})

test('the hourly sweep removes the files no row names once they are a day old, and the pieces of uploads cut short', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blank-sweep-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const filesDir = path.join(dir, 'files')
  fs.mkdirSync(filesDir)
  const db = openDb(dir)
  const storage = openStorage({ filesDir, adminId: ADMIN_ID, db, minFree: 0 })
  const NOW = Date.now()
  const DAY = 24 * 60 * 60 * 1000
  const me = Number(db.run(`insert into accounts (tidal_id, username, display_name, status, created) values ('1b2c3d4e-0000-4000-8000-000000000001', 'm', 'M', 'approved', 1)`).lastInsertRowid)
  const subject = Number(db.run(`insert into subjects (account_id, code, name, colour) values (?, 'CSC2032', 'Algorithms', '#7c9cff')`, me).lastInsertRowid)
  const named = { pdf: newFileName(me, '.pdf'), photo: newFileName(me, '.jpg'), point: newFileName(me, '.jpg') }
  db.run(`insert into sources (account_id, subject_id, kind, title, content, created, updated) values (?, ?, 'pdf', 'Slides', ?, 1, 1)`,
    me, subject, JSON.stringify({ file: named.pdf, slides: [] }))
  const topic = Number(db.run(`insert into topics (account_id, subject_id, source_kind, name, selection, points, created, updated) values (?, ?, 'keyfacts', 'T', 'null', ?, 1, 1)`,
    me, subject, JSON.stringify([{ id: 'a', text: 'x', heading: '', kind: 'whole', image: named.point }])).lastInsertRowid)
  const sitting = Number(db.run('insert into sittings (account_id, topic_id, started) values (?, ?, 1)', me, topic).lastInsertRowid)
  db.run(`insert into rounds (sitting_id, n, kind, mode, photo, results, got, total, created) values (?, 1, 'full', 'paper', ?, '{}', 0, 1, 1)`, sitting, named.photo)

  const files = {
    ...named,
    unnamed: newFileName(me, '.jpg'),
    fresh: newFileName(me, '.pdf'),
    gone: newFileName(me + 50, '.pdf'),
    cut: `${newFileName(me, '.pdf')}.part`,
    arriving: `${newFileName(me, '.jpg')}.part`,
    other: 'notes.txt',
  }
  for (const [what, name] of Object.entries(files)) {
    const file = path.join(filesDir, name)
    fs.writeFileSync(file, 'x')
    const at = (what === 'fresh' || what === 'arriving' ? NOW - DAY / 2 : NOW - 2 * DAY) / 1000
    fs.utimesSync(file, at, at)
  }
  assert.equal(storage.removeUnnamed(NOW), 3)
  assert.deepEqual(fs.readdirSync(filesDir).sort(), [named.pdf, named.photo, named.point, files.fresh, files.arriving, 'notes.txt'].sort())
  assert.equal(storage.removeUnnamed(NOW), 0, 'a second sweep finds nothing more')
})

test('a folder of thousands is swept in one pass over the rows, not one for each file', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blank-sweep-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const filesDir = path.join(dir, 'files')
  fs.mkdirSync(filesDir)
  const db = openDb(dir)
  const storage = openStorage({ filesDir, adminId: ADMIN_ID, db, minFree: 0 })
  const me = Number(db.run(`insert into accounts (tidal_id, username, display_name, status, created) values ('1b2c3d4e-0000-4000-8000-000000000001', 'm', 'M', 'approved', 1)`).lastInsertRowid)
  const subject = Number(db.run(`insert into subjects (account_id, code, name, colour) values (?, 'S', 'S', '#7c9cff')`, me).lastInsertRowid)
  const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
  const write = name => { fs.writeFileSync(path.join(filesDir, name), 'x'); fs.utimesSync(path.join(filesDir, name), old, old); return name }
  db.tx(() => {
    for (let i = 0; i < 100; i++) {
      const topic = Number(db.run(`insert into topics (account_id, subject_id, source_kind, name, selection, points, created, updated) values (?, ?, 'keyfacts', 'T', 'null', ?, 1, 1)`,
        me, subject, JSON.stringify([{ id: 'a', text: 'x'.repeat(5000), heading: '', kind: 'text' }])).lastInsertRowid)
      const sitting = Number(db.run('insert into sittings (account_id, topic_id, started) values (?, ?, 1)', me, topic).lastInsertRowid)
      for (let n = 1; n <= 20; n++) {
        db.run(`insert into rounds (sitting_id, n, kind, mode, photo, results, got, total, created) values (?, ?, 'full', 'paper', ?, '{}', 0, 1, 1)`, sitting, n, write(newFileName(me, '.jpg')))
      }
    }
  })
  const unnamed = write(newFileName(me, '.jpg'))
  const from = performance.now()
  assert.equal(storage.removeUnnamed(Date.now()), 1)
  const took = performance.now() - from
  assert.ok(!fs.existsSync(path.join(filesDir, unnamed)))
  assert.equal(fs.readdirSync(filesDir).length, 2000)
  assert.ok(took < 1500, `${took.toFixed(0)} ms`)
  db.raw.close()
})

test('the upload route keeps to the limits: refused with the reason, and nothing left behind', async t => {
  const tidal = await startFakeTidal()
  t.after(() => tidal.close())
  tidal.addAccount({ id: ADMIN_ID, username: 'nathaniel' })
  const blank = await startBlank({ BLANK_PREVIEW: '1', BLANK_FILES_LIMIT_BYTES: '20', BLANK_SAMPLE_FILES_LIMIT_BYTES: '10' }, { tidal })
  t.after(() => blank.stop())
  const user = await signInAs(blank, tidal, tidal.addAccount().id)
  const files = () => fs.readdirSync(blank.filesDir)

  const big = await upload(blank, user, 30)
  assert.equal(big.status, 507)
  assert.deepEqual(big.json, { error: `There isn't room for this in your 20 bytes for files. ${MAKE_ROOM}` })
  assert.deepEqual(files(), [])
  assert.equal((await upload(blank, user, 15)).status, 201)
  assert.equal((await upload(blank, user, 6, 'photo')).status, 507, '15 and 6 are over 20')
  assert.equal((await upload(blank, user, 5, 'photo')).status, 201)
  assert.equal(files().length, 2)

  // A sample's rows count against its limit with its files: its seeded sky alone is more than 10 bytes.
  const sample = await sampleSignIn(blank)
  assert.deepEqual((await upload(blank, sample, 5)).json, { error: SAMPLE_FULL('10 bytes') })

  const admin = await signInAs(blank, tidal, ADMIN_ID)
  assert.equal((await upload(blank, admin, 1000)).status, 201)
})

test('on a nearly full disk only the admin can upload', async t => {
  const tidal = await startFakeTidal()
  t.after(() => tidal.close())
  tidal.addAccount({ id: ADMIN_ID, username: 'nathaniel' })
  // More free space than any disk has, so the disk is always too full.
  const blank = await startBlank({ BLANK_MIN_FREE_BYTES: String(2 ** 52) }, { tidal })
  t.after(() => blank.stop())
  const user = await signInAs(blank, tidal, tidal.addAccount().id)
  const refused = await upload(blank, user, 10)
  assert.equal(refused.status, 507)
  assert.deepEqual(refused.json, { error: SHORT })
  assert.deepEqual(fs.readdirSync(blank.filesDir), [])
  const admin = await signInAs(blank, tidal, ADMIN_ID)
  assert.equal((await upload(blank, admin, 10)).status, 201)
})

/* ---------- Removing files ---------- */

test('removing a star removes the photos only it used; a source goes once no star uses it, its PDF with it once nothing names it', async t => {
  const tidal = await startFakeTidal()
  t.after(() => tidal.close())
  const blank = await startBlank({ BLANK_PREVIEW: '1' }, { tidal })
  t.after(() => blank.stop())
  const cookie = await sampleSignIn(blank)
  const files = () => fs.readdirSync(blank.filesDir)
  const subjectId = (await api(blank, cookie, 'GET', '/home')).json.subjects[0].id
  const pdf = (await upload(blank, cookie, 100)).json.file
  const pdfSource = title => api(blank, cookie, 'POST', '/sources', { subjectId, kind: 'pdf', title, content: { file: pdf, slides: [] } })
  const source = (await pdfSource('Slides')).json.id
  const copy = (await pdfSource('The same slides')).json.id
  const star = async name => (await api(blank, cookie, 'POST', '/topics', { subjectId, sourceId: source, name, selection: null, points: [{ id: 'a', text: name }] })).json.id
  const one = await star('One')
  const two = await star('Two')
  const only = (await upload(blank, cookie, 10, 'photo')).json.file
  const shared = (await upload(blank, cookie, 10, 'photo')).json.file
  for (const [topicId, photo] of [[one, only], [one, shared], [two, shared]]) {
    const sitting = (await api(blank, cookie, 'POST', '/sittings', { topicId })).json.id
    const round = await api(blank, cookie, 'POST', `/sittings/${sitting}/rounds`, { kind: 'full', mode: 'paper', results: { a: 1 }, photo })
    assert.equal(round.status, 201)
  }

  assert.deepEqual((await api(blank, cookie, 'DELETE', `/sources/${source}`)).json, { error: 'This PDF is used by 2 topics.' })
  // Another account can remove nothing of these, and a page on another site can't remove anything.
  const stranger = await sampleSignIn(blank)
  assert.equal((await api(blank, stranger, 'DELETE', `/topics/${one}`)).status, 404)
  assert.equal((await api(blank, stranger, 'DELETE', `/sources/${copy}`)).status, 404)
  assert.equal((await api(blank, cookie, 'DELETE', `/topics/${one}`, undefined, { Origin: 'https://evil.example' })).status, 403)
  assert.equal((await api(blank, cookie, 'DELETE', `/sources/${copy}`, undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403)
  assert.equal(files().length, 3)

  assert.equal((await api(blank, cookie, 'DELETE', `/topics/${one}`)).status, 200)
  assert.ok(!files().includes(only), 'the photo only that star used is gone')
  assert.ok(files().includes(shared), 'a photo another star still uses stays')
  const left = await api(blank, cookie, 'DELETE', `/sources/${source}`)
  assert.equal(left.status, 409)
  assert.deepEqual(left.json, { error: 'This PDF is used by 1 topic.' })
  assert.equal((await api(blank, cookie, 'DELETE', `/topics/${two}`)).status, 200)
  assert.ok(!files().includes(shared))
  assert.deepEqual((await api(blank, cookie, 'DELETE', `/sources/${source}`)).json, { ok: true })
  assert.equal((await api(blank, cookie, 'GET', `/sources/${source}`)).status, 404)
  assert.ok(files().includes(pdf), 'another source still names the PDF')
  assert.equal((await api(blank, cookie, 'DELETE', `/sources/${copy}`)).status, 200)
  assert.deepEqual(files(), [])

  // A note says which topics use it.
  const note = (await api(blank, cookie, 'GET', '/sources')).json.sources.find(s => s.title === 'Lesson 5: Turning points')
  assert.deepEqual((await api(blank, cookie, 'DELETE', `/sources/${note.id}`)).json, { error: 'This note is used by 2 topics: D-Day and Stalingrad. Delete those topics first to remove the note.' })
})

/* ---------- Room for rows ---------- */

/** Rows put straight into the server's database, `n` times, for a test that needs an account near a cap. */
function fill(db, n, sql, ...args) {
  const insert = db.prepare(sql)
  db.exec('begin')
  for (let i = 0; i < n; i++) insert.run(...args)
  db.exec('commit')
}
const FILLER_TOPIC = `insert into topics (account_id, subject_id, source_kind, name, selection, points, created, updated, sky_x, sky_y)
  values (?, ?, 'keyfacts', 'Filler', 'null', '[]', 1, 1, 100, 100)`
const FILLER_SOURCE = `insert into sources (account_id, subject_id, kind, title, content, created, updated) values (?, ?, 'note', 'Filler', '{"blocks":[]}', 1, 1)`
// A finished sitting on a star, and a round on a sitting.
const FILLER_SITTING = 'insert into sittings (account_id, topic_id, started, ended) values (?, ?, 1, 2)'
const FILLER_ROUND = `insert into rounds (sitting_id, n, kind, mode, results, got, total, created) values (?, 0, 'hints', 'typed', '{}', 0, 1, 1)`
const cardsOf = n => Array.from({ length: n }, (_, i) => ({ front: `Front ${i}`, back: `Back ${i}` }))

test("a sample's 101st star is refused with a sentence, as are its 51st PDF or note, a sitting's 201st round and its 201st card", async t => {
  const blank = await startBlank({ BLANK_PREVIEW: '1' })
  t.after(() => blank.stop())
  const cookie = await sampleSignIn(blank)
  const db = await blank.db()
  const me = db.prepare('select id from accounts where sample = 1').get().id
  const subjectId = db.prepare('select id from subjects where account_id = ? order by id limit 1').get(me).id
  const count = table => db.prepare(`select count(*) as n from ${table} where account_id = ?`).get(me).n
  const star = name => api(blank, cookie, 'POST', '/topics', { subjectId, name, selection: null, points: [{ id: 'a', text: 'A point' }] })

  // Several at once are all in or none is.
  const from = (await api(blank, cookie, 'POST', '/sources', { subjectId, kind: 'note', title: 'Three headings', content: { blocks: [] } })).json.id
  const three = () => api(blank, cookie, 'POST', `/sources/${from}/topics`, { topics: ['A', 'B', 'C'].map(name => ({ name, selection: null, points: [{ id: 'a', text: name }] })) })
  fill(db, 95 - count('topics'), FILLER_TOPIC, me, subjectId)
  assert.equal((await three()).status, 201)
  const crowded = await three()
  assert.deepEqual([crowded.status, crowded.json], [507, { error: 'The sample can have up to 100 topics, and these would make 101. Add fewer, or delete some to make room.' }])
  assert.equal(count('topics'), 98)
  fill(db, 1, FILLER_TOPIC, me, subjectId)
  const hundredth = await star('The hundredth')
  assert.equal(hundredth.status, 201)
  const topic = await star('One too many')
  assert.equal(topic.status, 507)
  assert.deepEqual(topic.json, { error: 'The sample can have up to 100 topics. Delete one to make room.' })

  fill(db, 49 - count('sources'), FILLER_SOURCE, me, subjectId)
  const note = () => api(blank, cookie, 'POST', '/sources', { subjectId, kind: 'note', title: 'Notes', content: { blocks: [] } })
  assert.equal((await note()).status, 201)
  const source = await note()
  assert.equal(source.status, 507)
  assert.deepEqual(source.json, { error: 'The sample can keep up to 50 PDFs and notes. Remove a PDF to make room.' })

  const sitting = (await api(blank, cookie, 'POST', '/sittings', { topicId: hundredth.json.id })).json.id
  fill(db, 199, `insert into rounds (sitting_id, n, kind, mode, results, got, total, created) values (?, 0, 'hints', 'typed', '{}', 0, 1, 1)`, sitting)
  const round = () => api(blank, cookie, 'POST', `/sittings/${sitting}/rounds`, { kind: 'full', mode: 'typed', results: { a: 1 } })
  assert.equal((await round()).status, 201)
  const over = await round()
  assert.equal(over.status, 507)
  assert.deepEqual(over.json, { error: 'A sitting can have up to 200 rounds. Finish this one and start another.' })

  const cards = n => api(blank, cookie, 'POST', '/cards', { subjectId, cards: cardsOf(n) })
  assert.equal((await cards(150)).status, 201)
  const past = await cards(51)
  assert.equal(past.status, 507)
  assert.deepEqual(past.json, { error: 'The sample can keep up to 200 cards, and these would go past that.' })
  assert.equal((await cards(50)).status, 201)
  assert.equal(count('cards'), 200)
})

test("a sample's 1,001st sitting and 5,001st round are refused with their sentences, and a refused start makes nothing", async t => {
  const blank = await startBlank({ BLANK_PREVIEW: '1' })
  t.after(() => blank.stop())
  const cookie = await sampleSignIn(blank)
  const db = await blank.db()
  const me = db.prepare('select id from accounts where sample = 1').get().id
  const sittings = () => db.prepare('select count(*) as n from sittings where account_id = ?').get(me).n
  const rounds = () => db.prepare('select count(*) as n from rounds r join sittings x on x.id = r.sitting_id where x.account_id = ?').get(me).n
  assert.ok(sittings() <= 100 && rounds() <= 500, `the seeded sample is well under both caps (${sittings()} sittings, ${rounds()} rounds)`)
  const subjectId = db.prepare('select id from subjects where account_id = ? order by id limit 1').get(me).id
  const topicId = (await api(blank, cookie, 'POST', '/topics', { subjectId, name: 'Star', selection: null, points: [{ id: 'a', text: 'A point' }] })).json.id
  const start = () => api(blank, cookie, 'POST', '/sittings', { topicId })

  // The account's 5,000th round is saved and its 5,001st refused, on a sitting far from its own 200.
  const open = (await start()).json.id
  const done = Number(db.prepare(FILLER_SITTING).run(me, topicId).lastInsertRowid)
  fill(db, 4999 - rounds(), FILLER_ROUND, done)
  const round = () => api(blank, cookie, 'POST', `/sittings/${open}/rounds`, { kind: 'full', mode: 'typed', results: { a: 1 } })
  assert.equal((await round()).status, 201)
  const over = await round()
  assert.deepEqual([over.status, over.json], [507, { error: 'The sample can keep up to 5,000 rounds. Delete a topic to make room.' }])
  assert.equal(rounds(), 5000, 'a refused round saves nothing')

  // Its 1,000th sitting starts and its 1,001st is refused.
  fill(db, 999 - sittings(), FILLER_SITTING, me, topicId)
  assert.equal((await start()).status, 201)
  const refused = await start()
  assert.deepEqual([refused.status, refused.json], [507, { error: 'The sample can keep up to 1,000 sittings. Delete a topic to make room.' }])
  assert.equal(sittings(), 1000, 'a refused start makes nothing')
})

test('only a sample has a cap on sittings and rounds: an account and the admin start their 1,001st sitting and save their 5,001st round', async t => {
  const tidal = await startFakeTidal()
  t.after(() => tidal.close())
  tidal.addAccount({ id: ADMIN_ID, username: 'nathaniel' })
  const blank = await startBlank({}, { tidal })
  t.after(() => blank.stop())
  const db = await blank.db()
  for (const tidalId of [tidal.addAccount().id, ADMIN_ID]) {
    tidal.addSubject(tidalId, { name: 'CSC2032 Algorithms' })
    const cookie = await signInAs(blank, tidal, tidalId)
    const subjectId = (await api(blank, cookie, 'GET', '/home')).json.subjects[0].id
    const me = db.prepare('select id from accounts where tidal_id = ?').get(tidalId).id
    const topicId = (await api(blank, cookie, 'POST', '/topics', { subjectId, name: 'Star', selection: null, points: [{ id: 'a', text: 'A point' }] })).json.id
    fill(db, 1000, FILLER_SITTING, me, topicId)
    fill(db, 5000, FILLER_ROUND, db.prepare('select max(id) as id from sittings where account_id = ?').get(me).id)
    const start = await api(blank, cookie, 'POST', '/sittings', { topicId })
    assert.equal(start.status, 201, 'the 1,001st sitting starts')
    const round = await api(blank, cookie, 'POST', `/sittings/${start.json.id}/rounds`, { kind: 'full', mode: 'typed', results: { a: 1 } })
    assert.equal(round.status, 201, 'the 5,001st round is saved')
  }
})

// A Tidal account's cards go to GetFlashed through Tidal (test/notes-cards.test.mjs), so Blank keeps none and has no cap on them.
test('everyone but the admin keeps to the caps: 1,000 stars and 500 PDFs and notes', async t => {
  const tidal = await startFakeTidal()
  t.after(() => tidal.close())
  tidal.addAccount({ id: ADMIN_ID, username: 'nathaniel' })
  const blank = await startBlank({}, { tidal })
  t.after(() => blank.stop())
  const db = await blank.db()
  for (const [tidalId, capped] of [[tidal.addAccount().id, true], [ADMIN_ID, false]]) {
    tidal.addSubject(tidalId, { name: 'CSC2032 Algorithms' })
    const cookie = await signInAs(blank, tidal, tidalId)
    const subjectId = (await api(blank, cookie, 'GET', '/home')).json.subjects[0].id
    const me = db.prepare('select id from accounts where tidal_id = ?').get(tidalId).id
    fill(db, 999, FILLER_TOPIC, me, subjectId)
    fill(db, 499, FILLER_SOURCE, me, subjectId)
    const star = () => api(blank, cookie, 'POST', '/topics', { subjectId, name: 'Star', selection: null, points: [{ id: 'a', text: 'A point' }] })
    const note = () => api(blank, cookie, 'POST', '/sources', { subjectId, kind: 'note', title: 'Notes', content: { blocks: [] } })
    assert.equal((await star()).status, 201)
    assert.equal((await note()).status, 201)
    const [s, n] = [await star(), await note()]
    if (capped) {
      assert.deepEqual([s.status, s.json], [507, { error: 'You can have up to 1,000 topics. Delete one to make room.' }])
      assert.deepEqual([n.status, n.json], [507, { error: 'You can keep up to 500 PDFs and notes. Remove a PDF to make room.' }])
    } else {
      assert.deepEqual([s.status, n.status], [201, 201], 'the admin has no caps')
    }
  }
})

test('at the free-space minimum every change by anyone but the admin is refused with a sentence; reads, removals and signing out go on', async t => {
  const tidal = await startFakeTidal()
  t.after(() => tidal.close())
  tidal.addAccount({ id: ADMIN_ID, username: 'nathaniel' })
  // More free space than any disk has, so the disk is always at the minimum.
  const blank = await startBlank({ BLANK_PREVIEW: '1', BLANK_MIN_FREE_BYTES: String(2 ** 52) }, { tidal })
  t.after(() => blank.stop())
  const SHORT_FOR_CHANGES = { error: "The server is short of space, so changes can't be saved right now." }
  const user = await signInAs(blank, tidal, tidal.addAccount().id)
  for (const [method, route, body] of [
    ['POST', '/topics', { subjectId: 1 }], ['PUT', '/topics/1', {}], ['POST', '/topics/1/nova-seen', {}], ['POST', '/sources', {}],
    ['PUT', '/sources/1', {}], ['POST', '/sources/1/topics', {}], ['POST', '/sittings', { topicId: 1 }], ['POST', '/sittings/1/activity', {}], ['POST', '/sittings/1/rounds', {}],
    ['POST', '/sittings/1/end', { seconds: 1 }], ['POST', '/cards', {}],
  ]) {
    const res = await api(blank, user, method, route, body)
    assert.deepEqual([res.status, res.json], [507, SHORT_FOR_CHANGES], `${method} ${route}`)
  }
  const sample = await api(blank, null, 'POST', '/preview/sample', {}, { 'cf-connecting-ip': '198.18.9.9' })
  assert.deepEqual([sample.status, sample.json], [507, SHORT_FOR_CHANGES])
  assert.equal((await api(blank, user, 'GET', '/home')).status, 200)
  assert.equal((await api(blank, user, 'DELETE', '/topics/999')).status, 404, 'a removal is never refused for room')
  const admin = await signInAs(blank, tidal, ADMIN_ID)
  assert.equal((await api(blank, admin, 'POST', '/topics', { subjectId: 999 })).status, 404, "the admin's change goes on to its own checks")
  assert.equal((await api(blank, user, 'POST', '/logout', {})).status, 200)
})

test("a sample's rows count against its 10 MB together with its files", async t => {
  const blank = await startBlank({ BLANK_PREVIEW: '1', BLANK_SAMPLE_FILES_LIMIT_BYTES: '300000' })
  t.after(() => blank.stop())
  const cookie = await sampleSignIn(blank)
  const subjectId = (await api(blank, cookie, 'GET', '/home')).json.subjects[0].id
  // A note of `bytes` characters, in lines of at most 4,000 (a note's own cap).
  const lines = bytes => Array.from({ length: Math.ceil(bytes / 4000) }, (_, i) => ({ type: 'para', text: 'x'.repeat(Math.min(4000, bytes - i * 4000)) }))
  const note = bytes => api(blank, cookie, 'POST', '/sources', { subjectId, kind: 'note', title: 'Big', content: { blocks: lines(bytes) } })
  // The seeded sky is well under 100 kB, so one 100 kB note fits and another 200 kB does not.
  assert.equal((await note(100_000)).status, 201)
  const big = await note(200_000)
  assert.equal(big.status, 507)
  assert.deepEqual(big.json, { error: SAMPLE_FULL('293 KB') })
  // An upload that would fit beside the files alone doesn't fit beside the rows.
  const photo = await upload(blank, cookie, 150_000, 'photo')
  assert.equal(photo.status, 507)
  assert.deepEqual(photo.json, { error: SAMPLE_FULL('293 KB') })
  assert.deepEqual(fs.readdirSync(blank.filesDir), [])
})

test("a sample's rows may take 3 MB of its room, however much of it is free", async t => {
  const blank = await startBlank({ BLANK_PREVIEW: '1' })
  t.after(() => blank.stop())
  const cookie = await sampleSignIn(blank)
  const subjectId = (await api(blank, cookie, 'GET', '/home')).json.subjects[0].id
  const blocks = Array.from({ length: 225 }, () => ({ type: 'para', text: 'x'.repeat(4000) }))
  const note = () => api(blank, cookie, 'POST', '/sources', { subjectId, kind: 'note', title: 'Big', content: { blocks } })
  for (let i = 0; i < 3; i++) assert.equal((await note()).status, 201)
  const full = await note()
  assert.deepEqual([full.status, full.json], [507, { error: 'The sample can keep up to 3 MB of notes and topics. Remove a topic to make room.' }])
})

test("a sample's sittings take room too, so starting and finishing them over and over fills it and is refused with the sentence", async t => {
  const blank = await startBlank({ BLANK_PREVIEW: '1', BLANK_SAMPLE_FILES_LIMIT_BYTES: String(90 * 1024) })
  t.after(() => blank.stop())
  const cookie = await sampleSignIn(blank)
  const star = (await api(blank, cookie, 'GET', '/sky')).json.stars[0]
  const count = async () => (await blank.db()).prepare('select count(*) as n from sittings').get().n
  let refused = null
  for (let i = 0; i < 400 && !refused; i++) {
    const start = await api(blank, cookie, 'POST', '/sittings', { topicId: star.id })
    if (start.status !== 201) refused = start
    else assert.equal((await api(blank, cookie, 'POST', `/sittings/${start.json.id}/end`, { seconds: 1 })).status, 200)
  }
  assert.ok(refused, 'refused before 400 sittings')
  assert.deepEqual([refused.status, refused.json], [507, { error: SAMPLE_FULL('90 KB') }])
  const made = await count()
  assert.equal((await api(blank, cookie, 'POST', '/sittings', { topicId: star.id })).status, 507)
  assert.equal(await count(), made, 'a refused start makes nothing')
})
