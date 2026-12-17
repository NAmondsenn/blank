// What a visitor who has not signed in sees (GET /api/preview): the admin's sky as anonymous stars, and a few numbers.
// Nothing in it may name or contain a topic, point, source, subject or exam. Units on a real database, then the route on
// the real server, with the admin's account given the sample sky so there are names to look for.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startFakeTidal } from './testing/fake-tidal.mjs'
import { ADMIN_ID, startBlank, signInAs, api, cookiesSet } from './testing/rig.mjs'
import './testing/warnings.mjs'

process.env.TZ = 'Europe/London'
const { openDb } = await import('../server/db.mjs')
const { seedSample } = await import('../server/seed.mjs')
const { STAGES } = await import('../server/stars.mjs')
const { previewData, previewCache } = await import('../server/preview.mjs')

const DAY = 24 * 60 * 60 * 1000
const STAR_KEYS = ['colour', 'fade', 'group', 'stage', 'x', 'y']
const BODY_KEYS = ['counts', 'healedThisWeek', 'minutesThisWeek', 'sittingsThisWeek', 'stars']
const zeros = () => Object.fromEntries(STAGES.map(stage => [stage, 0]))

function freshDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blank-preview-'))
  const db = openDb(dir)
  t.after(() => {
    db.raw.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return db
}

const addAccount = (db, name) => Number(db.run('insert into accounts (username, display_name, status, created) values (?, ?, ?, 1)', name, name, 'approved').lastInsertRowid)

/** Every piece of text the account holds that a visitor must never see: names, titles, notes, points, places. */
function textsOf(db, accountId) {
  const found = new Set()
  const walk = value => {
    if (typeof value === 'string') {
      if (value.trim().length >= 3) found.add(value)
    } else if (Array.isArray(value)) value.forEach(walk)
    else if (value && typeof value === 'object') Object.values(value).forEach(walk)
  }
  for (const s of db.all('select code, name from subjects where account_id = ?', accountId)) walk([s.code, s.name])
  for (const e of db.all('select name, location, notes from exams where account_id = ?', accountId)) walk([e.name, e.location, e.notes])
  for (const s of db.all('select title, content from sources where account_id = ?', accountId)) walk([s.title, JSON.parse(s.content)])
  for (const t of db.all('select name, points, selection from topics where account_id = ?', accountId)) walk([t.name, JSON.parse(t.points), JSON.parse(t.selection)])
  return [...found]
}

/** That `body` is made of the preview's numbers alone: known keys, numbers, stage names and #rrggbb colours. */
function numbersOnly(body) {
  assert.deepEqual(Object.keys(body).sort(), BODY_KEYS)
  assert.deepEqual(Object.keys(body.counts).sort(), [...STAGES].sort())
  for (const n of [...Object.values(body.counts), body.healedThisWeek, body.minutesThisWeek, body.sittingsThisWeek]) {
    assert.ok(Number.isInteger(n) && n >= 0, String(n))
  }
  for (const star of body.stars) {
    assert.deepEqual(Object.keys(star).sort(), STAR_KEYS)
    assert.ok(Number.isFinite(star.x) && Number.isFinite(star.y) && Number.isFinite(star.fade))
    assert.ok(STAGES.includes(star.stage), star.stage)
    assert.match(star.colour, /^#[0-9a-f]{6}$/)
    assert.ok(Number.isInteger(star.group) && star.group >= 1, String(star.group))
  }
}

/** The subject behind each of the preview's stars, found by its place (a test's own look into the database). */
function subjectsOf(db, accountId, stars) {
  const at = new Map(db.all('select sky_x as x, sky_y as y, subject_id from topics where account_id = ?', accountId).map(t => [`${t.x},${t.y}`, t.subject_id]))
  return stars.map(s => at.get(`${s.x},${s.y}`))
}

/** That the stars' groups are one per subject, numbered 1, 2, 3 in the order each first appears in the place-sorted list. */
function groupsBySubject(body, subjects) {
  const seen = []
  body.stars.forEach((star, i) => {
    if (!seen.includes(star.group)) seen.push(star.group)
    const same = body.stars.filter((_, j) => subjects[j] === subjects[i]).map(s => s.group)
    assert.ok(same.every(g => g === star.group), 'one subject, one group')
  })
  assert.deepEqual(seen, seen.map((_, i) => i + 1), 'numbered by first appearance')
  assert.equal(seen.length, new Set(subjects).size, 'one group per subject')
}

/* ---------- Units ---------- */

test('with no admin account, or an admin with nothing yet, the preview is zeros and an empty sky', t => {
  const db = freshDb(t)
  const empty = { stars: [], counts: zeros(), healedThisWeek: 0, minutesThisWeek: 0, sittingsThisWeek: 0 }
  assert.deepEqual(previewData(db, null, Date.now()), empty)
  assert.deepEqual(previewData(db, addAccount(db, 'admin'), Date.now()), empty)
})

test("the admin's sky as anonymous stars: where each is, its stage and fade, its subject's colour, and the week's numbers", t => {
  const db = freshDb(t)
  const now = new Date(2026, 11, 15, 20, 0).getTime()
  const admin = addAccount(db, 'admin')
  seedSample(db, admin, now)
  const body = previewData(db, admin, now)
  numbersOnly(body)
  assert.equal(body.stars.length, 28)
  const c = body.counts
  assert.deepEqual([c.shining + c.cooling, c.giant + c.dying, c.nova + c.remnant, c.new], [12, 6, 3, 7])
  assert.equal(Object.values(c).reduce((a, b) => a + b, 0), 28)
  for (const stage of STAGES) assert.equal(body.stars.filter(s => s.stage === stage).length, c[stage], stage)
  assert.deepEqual([body.healedThisWeek, body.sittingsThisWeek, body.minutesThisWeek], [3, 5, 130])
  // Each star is where its topic is, in its subject's colour.
  const topics = db.all('select t.sky_x as x, t.sky_y as y, s.colour from topics t join subjects s on s.id = t.subject_id where t.account_id = ?', admin)
  const key = s => `${s.x},${s.y},${s.colour}`
  assert.deepEqual(body.stars.map(key).sort(), topics.map(key).sort())
  // A remnant fades; a living star does not.
  assert.ok(body.stars.some(s => s.stage === 'remnant' && s.fade > 0))
  assert.ok(body.stars.filter(s => s.stage === 'shining').every(s => s.fade === 0))
  // Another account's stars are not in it.
  const other = addAccount(db, 'other')
  seedSample(db, other, now)
  assert.equal(previewData(db, admin, now).stars.length, 28)
})

test('each star says which constellation it is in as a small number, never an id: one per subject, by first appearance in place order (ruling R28)', t => {
  const db = freshDb(t)
  const now = Date.now()
  const admin = addAccount(db, 'admin')
  // Subject ids that are not 1, 2, 3, so a group that were an id would show.
  for (let i = 0; i < 5; i++) db.run("insert into subjects (account_id, code, name, colour, slot, sky_cx, sky_cy, sky_r) values (?, ?, 'x', '#ffffff', 0, 0, 0, 0)", addAccount(db, `filler${i}`), `F${i}`)
  seedSample(db, admin, now)
  const body = previewData(db, admin, now)
  numbersOnly(body)
  const subjects = subjectsOf(db, admin, body.stars)
  assert.ok(subjects.every(id => id > 5), 'the subjects are not numbered from 1')
  groupsBySubject(body, subjects)
  assert.equal(body.stars[0].group, 1)
})

test('two subjects in one colour, or two whose colours are not colours, stay two constellations (ruling R28)', t => {
  const db = freshDb(t)
  const now = Date.now()
  const admin = addAccount(db, 'admin')
  seedSample(db, admin, now)
  // Every subject in one colour.
  db.run("update subjects set colour = '#45e6cf' where account_id = ?", admin)
  const one = previewData(db, admin, now)
  numbersOnly(one)
  assert.ok(one.stars.every(s => s.colour === '#45e6cf'))
  const subjects = subjectsOf(db, admin, one.stars)
  assert.equal(new Set(subjects).size, 3)
  groupsBySubject(one, subjects)
  assert.equal(new Set(one.stars.map(s => s.group)).size, 3)
  // Every subject's colour unusable, so each is drawn plain.
  db.run("update subjects set colour = 'not a colour' where account_id = ?", admin)
  const plain = previewData(db, admin, now)
  numbersOnly(plain)
  assert.ok(plain.stars.every(s => s.colour === '#a3a8cf'))
  groupsBySubject(plain, subjectsOf(db, admin, plain.stars))
  assert.equal(new Set(plain.stars.map(s => s.group)).size, 3)
  // Still nothing that names: no id, no code, no name.
  const text = JSON.stringify(plain)
  for (const word of ['"id"', 'subject', 'CSC20', 'name', 'code']) assert.ok(!text.includes(word), word)
})

test('a colour that is not #rrggbb is never passed on: the star gets a plain one', t => {
  const db = freshDb(t)
  const now = Date.now()
  const admin = addAccount(db, 'admin')
  seedSample(db, admin, now)
  db.run(`update subjects set colour = 'CSC2032 Algorithm Design' where account_id = ? and code = 'CSC2032'`, admin)
  db.run(`update subjects set colour = '#ABCDEF' where account_id = ? and code = 'CSC2031'`, admin)
  const body = previewData(db, admin, now)
  numbersOnly(body)
  assert.ok(!JSON.stringify(body).includes('Algorithm'))
  assert.ok(body.stars.some(s => s.colour === '#abcdef'))
})

test('the preview is worked out at most once a minute, and a failure is not kept', () => {
  const clock = { at: 0 }
  let made = 0
  let fail = false
  const preview = previewCache({
    compute: at => {
      made += 1
      if (fail) throw new Error('database locked')
      return { at }
    },
    ttlMs: 60_000,
    now: () => clock.at,
  })
  assert.deepEqual(preview(), { at: 0 })
  clock.at = 59_999
  assert.deepEqual(preview(), { at: 0 })
  assert.equal(made, 1)
  clock.at = 60_000
  fail = true
  assert.throws(() => preview(), /database locked/)
  assert.throws(() => preview(), /database locked/)
  assert.equal(made, 3, 'tried again each time')
  fail = false
  assert.deepEqual(preview(), { at: 60_000 })
  assert.equal(made, 4)
})

/* ---------- The route ---------- */

let tidal
let blank
let adminCookie
let adminId
before(async () => {
  tidal = await startFakeTidal()
  tidal.addAccount({ id: ADMIN_ID, username: 'nathaniel', displayName: 'Nathaniel' })
  blank = await startBlank({}, { tidal })
  adminCookie = await signInAs(blank, tidal, ADMIN_ID)
  // The admin's account holds the sample sky, written beside the running server.
  const db = openDb(blank.dataDir)
  adminId = db.get('select id from accounts where tidal_id = ?', ADMIN_ID).id
  seedSample(db, adminId, Date.now())
  db.raw.close()
})
after(async () => {
  await blank?.stop()
  await tidal?.close()
})

test('a visitor gets the admin\'s stars and numbers, kept for a minute by anyone, and no name or text from his sky', async () => {
  const res = await api(blank, null, 'GET', '/preview')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'public, max-age=60')
  assert.match(res.headers.get('content-type'), /^application\/json/)
  assert.equal(res.headers.getSetCookie().length, 0)
  numbersOnly(res.json)
  assert.equal(res.json.stars.length, 28)
  assert.equal(res.json.sittingsThisWeek, 5)

  const db = openDb(blank.dataDir)
  const texts = textsOf(db, adminId)
  db.raw.close()
  assert.ok(texts.length > 300, `only ${texts.length} texts to look for`)
  for (const text of texts) {
    assert.ok(!res.text.includes(text), `the preview holds "${text}"`)
    assert.ok(!res.text.includes(JSON.stringify(text).slice(1, -1)), `the preview holds "${text}" as JSON`)
  }
})

test('the preview is the same signed in or not, and never renews or sets a cookie', async () => {
  const visitor = await api(blank, null, 'GET', '/preview')
  const other = await signInAs(blank, tidal, tidal.addAccount().id)
  // The admin's session is due to slide, which on any of his own routes renews its cookie.
  const db = await blank.db()
  db.prepare('update sessions set last_seen = ? where account_id = ?').run(Date.now() - 2 * DAY, adminId)
  for (const cookie of [adminCookie, other]) {
    const res = await api(blank, cookie, 'GET', '/preview')
    assert.equal(res.status, 200)
    assert.equal(res.text, visitor.text)
    assert.equal(res.headers.getSetCookie().length, 0)
    assert.equal(res.headers.get('cache-control'), 'public, max-age=60')
  }
  assert.ok(cookiesSet(await api(blank, adminCookie, 'GET', '/sky')).blank_session, 'his own routes do renew it')
})

test('the server works the preview out once a minute, so a crowd of visitors costs nothing', async () => {
  const first = await api(blank, null, 'GET', '/preview')
  const db = await blank.db()
  db.prepare("delete from topics where account_id = ? and name = 'Bellman-Ford'").run(adminId)
  const again = await api(blank, null, 'GET', '/preview')
  assert.equal(again.text, first.text)
  assert.equal(again.json.stars.length, 28)
})

test('before the admin has ever signed in, the preview is zeros and an empty sky', async t => {
  const fresh = await startBlank({}, { tidal })
  t.after(() => fresh.stop())
  const other = await signInAs(fresh, tidal, tidal.addAccount().id)
  for (const cookie of [null, other]) {
    const res = await api(fresh, cookie, 'GET', '/preview')
    assert.equal(res.status, 200)
    assert.deepEqual(res.json, { stars: [], counts: zeros(), healedThisWeek: 0, minutesThisWeek: 0, sittingsThisWeek: 0 })
  }
})
