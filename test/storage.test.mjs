// Room for uploaded files: each account's limit (1 GB, a sample 25 MB, the admin none) and the free-disk guard (under
// 1 GB free, nobody but the admin adds files). Units with small limits and a made-up disk, then the upload route on the
// real server with the limits set small.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startFakeTidal } from './testing/fake-tidal.mjs'
import { ADMIN_ID, startBlank, signInAs, sampleSignIn } from './testing/rig.mjs'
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

const ROOM = "There isn't room for this in your 100 bytes for files."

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
  assert.equal(storage.reserve(SAMPLE, 41).refused, "There isn't room for this in the sample's 40 bytes for files.")
  assert.equal(storage.reserve(SAMPLE, 40).refused, undefined)
  write(ADMIN.id, 10_000)
  assert.equal(storage.reserve(ADMIN, 10 * GB).refused, undefined)
})

test('the limits are 1 GB for an account and 25 MB for a sample unless given', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blank-storage-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const storage = openStorage({ filesDir: dir, dataDir: dir, adminId: ADMIN_ID, statfs: () => ({ bavail: 100 * GB, bsize: 1 }) })
  assert.equal(storage.reserve(USER, GB + 1).refused, "There isn't room for this in your 1 GB for files.")
  assert.equal(storage.reserve(SAMPLE, 25 * MB + 1).refused, "There isn't room for this in the sample's 25 MB for files.")
  assert.equal(storage.reserve(USER, GB).refused, undefined)
})

test('with under the minimum free on the data disk, nobody but the admin adds files', t => {
  const { dir, disk, storage } = setup(t)
  disk.free = 999
  const short = { status: 507, refused: "The server is short of space, so new files can't be added right now." }
  assert.deepEqual(storage.reserve(USER, 1), short)
  assert.deepEqual(storage.reserve(SAMPLE, 1), short)
  assert.equal(storage.reserve(ADMIN, 1).refused, undefined)
  disk.free = 1000
  assert.equal(storage.reserve(USER, 1).refused, undefined)
  assert.ok(disk.asked.every(folder => folder === dir), 'the data folder is the one asked about')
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
  assert.deepEqual(big.json, { error: "There isn't room for this in your 20 bytes for files." })
  assert.deepEqual(files(), [])
  assert.equal((await upload(blank, user, 15)).status, 201)
  assert.equal((await upload(blank, user, 6, 'photo')).status, 507, '15 and 6 are over 20')
  assert.equal((await upload(blank, user, 5, 'photo')).status, 201)
  assert.equal(files().length, 2)

  const sample = await sampleSignIn(blank)
  assert.deepEqual((await upload(blank, sample, 11)).json, { error: "There isn't room for this in the sample's 10 bytes for files." })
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
  assert.deepEqual(refused.json, { error: "The server is short of space, so new files can't be added right now." })
  assert.deepEqual(fs.readdirSync(blank.filesDir), [])
  const admin = await signInAs(blank, tidal, ADMIN_ID)
  assert.equal((await upload(blank, admin, 10)).status, 201)
})
