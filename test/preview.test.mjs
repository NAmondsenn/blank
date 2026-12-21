// What a visitor who has not signed in sees (GET /api/preview): a made-up sky and made-up numbers for this week, never
// any account's. Units first, then the route on the real server, with accounts that have stars of their own (under names
// of their own) so a preview that read them would show.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeTidal } from './testing/fake-tidal.mjs'
import { ADMIN_ID, startBlank, signInAs, api, cookiesSet } from './testing/rig.mjs'
import './testing/warnings.mjs'

process.env.TZ = 'Europe/London'
const { openDb } = await import('../server/db.mjs')
const { seedSample } = await import('../server/seed.mjs')
const { STAGES } = await import('../server/stars.mjs')
const { previewData, previewCache } = await import('../server/preview.mjs')

const DAY = 24 * 60 * 60 * 1000
const BODY_KEYS = ['counts', 'healedThisWeek', 'minutesThisWeek', 'sittingsThisWeek', 'stars', 'subjects']
const CODES = ['Artificial Intelligence', 'The Solar System', 'World War II']

/** That `body` is a made-up sky as the map draws it, with its numbers: 28 stars in 3 subjects, every stage there, and
 * believable figures for this week. */
function madeUp(body) {
  assert.deepEqual(Object.keys(body).sort(), BODY_KEYS)
  assert.deepEqual(body.subjects.map(s => s.code), CODES)
  assert.ok(body.subjects.every(s => (s.name || s.code) && /^#[0-9a-f]{6}$/i.test(s.colour)))
  assert.equal(body.stars.length, 28)
  const subjects = new Set(body.subjects.map(s => s.id))
  assert.ok(body.stars.every(s => subjects.has(s.subjectId) && s.name && Number.isFinite(s.x) && Number.isFinite(s.y)))
  const c = body.counts
  assert.deepEqual(Object.keys(c).sort(), [...STAGES].sort())
  assert.deepEqual([c.shining + c.cooling, c.giant + c.dying, c.nova + c.remnant, c.new], [12, 6, 3, 7])
  for (const stage of STAGES) {
    assert.ok(c[stage] > 0, `a ${stage} star`)
    assert.equal(body.stars.filter(s => s.star.stage === stage).length, c[stage], stage)
  }
  assert.deepEqual([body.healedThisWeek, body.sittingsThisWeek, body.minutesThisWeek], [3, 5, 130])
}

/** Gives every text the account holds a name of its own, so the test can look for it, and moves its stars and takes
 * their sittings, so a preview read from it would show other places and other stages. */
function makeOwn(db, accountId) {
  db.run("update subjects set code = 'OWN' || id, name = 'Own subject ' || id where account_id = ?", accountId)
  db.run("update topics set name = 'Own topic ' || id, sky_x = sky_x + 3, sky_y = sky_y + 3 where account_id = ?", accountId)
  db.run("update exams set name = 'Own exam ' || id where account_id = ?", accountId)
  db.run("update sources set title = 'Own source ' || id where account_id = ?", accountId)
  db.run('delete from sittings where account_id = ?', accountId)
}

/** Every name the account holds that a visitor must never see, and where its stars are. */
function ownOf(db, accountId) {
  const texts = [
    ...db.all('select code, name from subjects where account_id = ?', accountId).flatMap(s => [s.code, s.name]),
    ...db.all('select name from topics where account_id = ?', accountId).map(t => t.name),
    ...db.all('select name from exams where account_id = ?', accountId).map(e => e.name),
    ...db.all('select title from sources where account_id = ?', accountId).map(s => s.title),
  ]
  const places = db.all('select sky_x as x, sky_y as y from topics where account_id = ?', accountId).map(t => `${t.x},${t.y}`)
  return { texts, places }
}

/* ---------- Units ---------- */

test('the preview is a made-up sky: 28 topics in 3 subjects, every stage there, with believable numbers for this week', () => {
  const now = new Date(2026, 11, 15, 20, 0).getTime()
  const body = previewData(now)
  madeUp(body)
  // Names show, since none of it is real; a remnant fades, a living star does not.
  assert.ok(body.stars.some(s => s.name === 'D-Day'))
  assert.ok(body.stars.some(s => s.star.stage === 'remnant' && s.star.fade > 0))
  assert.ok(body.stars.filter(s => s.star.stage === 'shining').every(s => s.star.fade === 0))
})

test('the made-up sky reads the same whenever it is asked for, and is made afresh each time', () => {
  for (const at of [new Date(2026, 11, 17, 21, 0), new Date(2027, 3, 2, 9, 30), new Date(2027, 0, 14, 23, 50)]) madeUp(previewData(at.getTime()))
  const now = Date.now()
  assert.deepEqual(previewData(now), previewData(now))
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
let own
before(async () => {
  tidal = await startFakeTidal()
  tidal.addAccount({ id: ADMIN_ID, username: 'nathaniel', displayName: 'Nathaniel' })
  blank = await startBlank({}, { tidal })
  adminCookie = await signInAs(blank, tidal, ADMIN_ID)
  const otherId = tidal.addAccount().id
  await signInAs(blank, tidal, otherId)
  // The admin and another account each hold a sky of their own, under names of their own, written beside the server.
  const db = openDb(blank.dataDir)
  adminId = db.get('select id from accounts where tidal_id = ?', ADMIN_ID).id
  const other = db.get('select id from accounts where tidal_id = ?', otherId).id
  own = { texts: [], places: [] }
  for (const id of [adminId, other]) {
    seedSample(db, id, Date.now())
    makeOwn(db, id)
    const o = ownOf(db, id)
    own.texts.push(...o.texts)
    own.places.push(...o.places)
  }
  db.raw.close()
})
after(async () => {
  await blank?.stop()
  await tidal?.close()
})

test("a visitor gets the made-up sky and numbers, kept for a minute by anyone, and nothing of any account's", async () => {
  const res = await api(blank, null, 'GET', '/preview')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'public, max-age=60')
  assert.match(res.headers.get('content-type'), /^application\/json/)
  assert.equal(res.headers.getSetCookie().length, 0)
  madeUp(res.json)
  assert.ok(own.texts.length > 60, `only ${own.texts.length} names to look for`)
  for (const text of own.texts) assert.ok(!res.text.includes(text), `the preview holds "${text}"`)
  const places = new Set(own.places)
  assert.ok(res.json.stars.every(s => !places.has(`${s.x},${s.y}`)), "no star stands where an account's does")
})

test('the preview is the same signed in or not, and never renews or sets a cookie', async () => {
  const visitor = await api(blank, null, 'GET', '/preview')
  const other = await signInAs(blank, tidal, tidal.addAccount().id)
  // The admin's session is due to slide, which on any of the user's own routes renews its cookie.
  const db = await blank.db()
  db.prepare('update sessions set last_seen = ? where account_id = ?').run(Date.now() - 2 * DAY, adminId)
  for (const cookie of [adminCookie, other]) {
    const res = await api(blank, cookie, 'GET', '/preview')
    assert.equal(res.status, 200)
    assert.equal(res.text, visitor.text)
    assert.equal(res.headers.getSetCookie().length, 0)
    assert.equal(res.headers.get('cache-control'), 'public, max-age=60')
  }
  assert.ok(cookiesSet(await api(blank, adminCookie, 'GET', '/sky')).blank_session, "the admin's own routes do renew it")
})

test("before the admin has ever signed in, and with no account at all, a visitor still gets the made-up sky", async t => {
  const fresh = await startBlank({}, { tidal })
  t.after(() => fresh.stop())
  const res = await api(fresh, null, 'GET', '/preview')
  assert.equal(res.status, 200)
  madeUp(res.json)
  assert.equal((await fresh.db()).prepare('select count(*) as n from accounts').get().n, 0, 'and no account is made for it')
})
