// Room for uploaded files: each account's limit (1 GB, a sample 25 MB, the admin none) and the free-disk guard (under
// 1 GB free, nobody but the admin adds files). Units with small limits and a made-up disk, then the upload route on the
// real server with the limits set small.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startFakeTidal } from './testing/fake-tidal.mjs'
import { ADMIN_ID, startBlank, signInAs, sampleSignIn, api } from './testing/rig.mjs'
import { newFileName } from '../server/accounts.mjs'
import { openStorage, describeSize } from '../server/storage.mjs'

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

const MAKE_ROOM = 'Remove a PDF or a star with photos to make room.'
const ROOM = `There isn't room for this in your 100 bytes for files. ${MAKE_ROOM}`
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
  assert.equal(storage.reserve(SAMPLE, 41).refused, `There isn't room for this in the sample's 40 bytes for files. ${MAKE_ROOM}`)
  assert.equal(storage.reserve(SAMPLE, 40).refused, undefined)
  write(ADMIN.id, 10_000)
  assert.equal(storage.reserve(ADMIN, 10 * GB).refused, undefined)
})

test('the limits are 1 GB for an account and 25 MB for a sample unless given', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blank-storage-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const storage = openStorage({ filesDir: dir, dataDir: dir, adminId: ADMIN_ID, statfs: () => ({ bavail: 100 * GB, bsize: 1 }) })
  assert.equal(storage.reserve(USER, GB + 1).refused, `There isn't room for this in your 1 GB for files. ${MAKE_ROOM}`)
  assert.equal(storage.reserve(SAMPLE, 25 * MB + 1).refused, `There isn't room for this in the sample's 25 MB for files. ${MAKE_ROOM}`)
  assert.equal(storage.reserve(USER, GB).refused, undefined)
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
  assert.equal(storage.reserve(SAMPLE, 1).refused, SHORT, "but what he is sending counts for everyone else")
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

async function upload(blank, cookie, bytes, kind = 'pdf') {
  const res = await fetch(`${blank.base}/api/uploads?kind=${kind}`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': kind === 'pdf' ? 'application/pdf' : 'image/jpeg' },
    body: Buffer.alloc(bytes, 'x'),
  })
  return { status: res.status, json: await res.json() }
}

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

  const sample = await sampleSignIn(blank)
  assert.deepEqual((await upload(blank, sample, 11)).json, { error: `There isn't room for this in the sample's 10 bytes for files. ${MAKE_ROOM}` })
  assert.equal((await upload(blank, sample, 10)).status, 201)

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

  assert.deepEqual((await api(blank, cookie, 'DELETE', `/sources/${source}`)).json, { error: 'This PDF is used by 2 stars.' })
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
  assert.deepEqual(left.json, { error: 'This PDF is used by 1 star.' })
  assert.equal((await api(blank, cookie, 'DELETE', `/topics/${two}`)).status, 200)
  assert.ok(!files().includes(shared))
  assert.deepEqual((await api(blank, cookie, 'DELETE', `/sources/${source}`)).json, { ok: true })
  assert.equal((await api(blank, cookie, 'GET', `/sources/${source}`)).status, 404)
  assert.ok(files().includes(pdf), 'another source still names the PDF')
  assert.equal((await api(blank, cookie, 'DELETE', `/sources/${copy}`)).status, 200)
  assert.deepEqual(files(), [])

  // A note or a template says what it is.
  const note = (await api(blank, cookie, 'GET', '/sources')).json.sources.find(s => s.title === 'Week 6: Shortest paths')
  assert.deepEqual((await api(blank, cookie, 'DELETE', `/sources/${note.id}`)).json, { error: 'This note is used by 2 stars.' })
})
