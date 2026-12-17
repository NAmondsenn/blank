// Sittings left open (ruling R23). The page's clock counts from start to stop and never stops itself, so a sitting goes
// on until it is finished. Each activity the page sends stores its clock and when someone was last at the sitting. A
// topic opened again within 12 hours of that carries on with its rounds so far, and Tonight names it. After 12 hours with
// no activity at all, the hourly sweep finishes it at its last activity, with the clock stored then (as "I'd stopped"
// would), and stops Tidal's timer if the sitting owns it. First the sweep, on a real database with the fake Tidal and a
// clock the test moves; then the routes, on the real server.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startFakeTidal, APP_KEY } from './testing/fake-tidal.mjs'
import { ADMIN_ID, startBlank, signInAs, sampleSignIn, api } from './testing/rig.mjs'
import './testing/warnings.mjs'

process.env.TZ = 'Europe/London'
const { openDb } = await import('../server/db.mjs')
const { openAccounts } = await import('../server/accounts.mjs')
const { tidalClient } = await import('../server/tidal-client.mjs')
const { openStudySync, openSittingTimer } = await import('../server/tidal-sync.mjs')
const { IDLE_MS, sweepIdleSittings, startIdleSweep } = await import('../server/sittings.mjs')

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const T0 = 1_800_000_000_000
const sha = text => crypto.createHash('sha256').update(text).digest('base64url')

/** What the code under test logs, kept for the test instead of printed. */
function logs(t) {
  const lines = []
  const { log, warn, error } = console
  console.log = (...args) => lines.push(args.join(' '))
  console.warn = (...args) => lines.push(args.join(' '))
  console.error = (...args) => lines.push(args.join(' '))
  t.after(() => Object.assign(console, { log, warn, error }))
  return lines
}

/** A fresh database with the fake Tidal, the accounts and Tidal's timer on a clock the test moves. */
async function unit(t) {
  const lines = logs(t)
  const tidal = await startFakeTidal()
  t.after(() => tidal.close())
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blank-sittings-'))
  const db = openDb(dataDir)
  t.after(() => {
    db.raw.close()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })
  const client = tidalClient({ url: tidal.url, appKey: APP_KEY })
  const clock = { at: T0 }
  const now = () => clock.at
  const accounts = openAccounts(db, { adminId: ADMIN_ID, client, filesDir: path.join(dataDir, 'files'), now })
  const study = openStudySync({ db, accounts, client, now })
  const timer = openSittingTimer({ db, accounts, client, now })
  /** An account of Blank's own with a subject and a topic in it, never linked to Tidal. */
  function plainAccount(name = 'plain') {
    const id = Number(db.run(`insert into accounts (username, display_name, status, created) values (?, ?, 'approved', 1)`, name, name).lastInsertRowid)
    const subject = Number(db.run(`insert into subjects (account_id, code, name, colour) values (?, 'CSC2032', 'Algorithms', '#45e6cf')`, id).lastInsertRowid)
    return { id, topic: addTopic(db, id, subject) }
  }
  /** A Tidal account, signed in the way the callback does, with its subjects read and a topic in the first. */
  async function tidalAccount() {
    const user = tidal.addAccount()
    const subject = tidal.addSubject(user.id, { name: 'CSC2032 Algorithms' })
    const verifier = crypto.randomBytes(32).toString('base64url')
    const reply = await client.token(tidal.issueCode(user.id, sha(verifier)), verifier)
    accounts.signedIn({ account: reply.body.account, grant: reply.body.grant })
    const id = db.get('select id from accounts where tidal_id = ?', user.id).id
    await study.refresh(id)
    const subjectHere = db.get('select id from subjects where tidal_id = ?', subject.id).id
    return { user, subject, id, topic: addTopic(db, id, subjectHere) }
  }
  /** A sitting of the account on the topic: started, last active (null as on a row from before), its clock, and ended. */
  function sitting(accountId, topic, { started = clock.at, active = started, elapsed = 0, ended = null, seconds = 0 } = {}) {
    return Number(db.run('insert into sittings (account_id, topic_id, started, active_at, elapsed, ended, seconds) values (?, ?, ?, ?, ?, ?, ?)',
      accountId, topic, started, active, elapsed, ended, seconds).lastInsertRowid)
  }
  const row = id => db.get('select ended, seconds, tidal, tidal_started from sittings where id = ?', id)
  return { lines, tidal, db, clock, accounts, timer, plainAccount, tidalAccount, sitting, row }
}

function addTopic(db, accountId, subjectId) {
  return Number(db.run(`insert into topics (account_id, subject_id, source_kind, name, selection, points, created, updated, sky_x, sky_y)
    values (?, ?, 'keyfacts', 'Bellman-Ford', 'null', '[{"id":"a","text":"x","heading":"","kind":"text"}]', 1, 1, 300, 300)`, accountId, subjectId).lastInsertRowid)
}

/* ---------- The sweep ---------- */

test('a sitting with no activity for 12 hours is finished at its last activity with the clock it last sent; one active since stays open', async t => {
  const { db, clock, timer, plainAccount, sitting, row, lines } = await unit(t)
  const a = plainAccount('a')
  const b = plainAccount('b')
  const last = T0 - IDLE_MS
  const idle = sitting(a.id, a.topic, { started: last - HOUR, active: last, elapsed: 1500 })
  const justUnder = sitting(a.id, a.topic, { started: last - HOUR, active: last + 1, elapsed: 900 })
  const done = sitting(a.id, a.topic, { started: last - 2 * HOUR, active: last - HOUR, ended: last - HOUR, seconds: 1200 })
  // From before the clock was stored: no last activity, so its start stands for it, or its last round when it has one.
  const old = sitting(b.id, b.topic, { started: last - 3 * HOUR, active: null })
  const oldWithRound = sitting(b.id, b.topic, { started: last - 3 * HOUR, active: null })
  db.run(`insert into rounds (sitting_id, n, kind, mode, results, got, total, created) values (?, 1, 'full', 'typed', '{"a":1}', 1, 1, ?)`, oldWithRound, last + HOUR)
  // A huge clock is kept to the finish's 12 hours.
  const runaway = sitting(b.id, b.topic, { started: last - 30 * HOUR, active: last - 20 * HOUR, elapsed: 50 * 3600 })

  const finished = await sweepIdleSittings({ db, timer, now: clock.at })
  assert.deepEqual(finished.sort((x, y) => x - y), [idle, old, runaway].sort((x, y) => x - y))
  assert.deepEqual([row(idle).ended, row(idle).seconds], [last, 1500])
  assert.deepEqual([row(old).ended, row(old).seconds], [last - 3 * HOUR, 0])
  assert.deepEqual([row(runaway).ended, row(runaway).seconds], [last - 20 * HOUR, 12 * 3600])
  assert.deepEqual([row(justUnder).ended, row(oldWithRound).ended], [null, null])
  assert.deepEqual([row(done).ended, row(done).seconds], [last - HOUR, 1200], 'a finished sitting is left as it was')
  for (const id of [idle, old, runaway]) assert.equal(row(id).tidal, 'off', 'never linked to Tidal, so not counted there')
  assert.deepEqual(lines, ['Finished 3 sittings left with no activity for 12 hours.'])

  // Run again, nothing is left to do, and nothing is said.
  lines.length = 0
  assert.deepEqual(await sweepIdleSittings({ db, timer, now: clock.at }), [])
  assert.deepEqual(lines, [])
  // A minute on, the one just under 12 hours has had its 12 hours too.
  clock.at += MINUTE
  assert.deepEqual(await sweepIdleSittings({ db, timer, now: clock.at }), [justUnder])
  assert.deepEqual([row(justUnder).ended, row(justUnder).seconds], [last + 1, 900])
})

test("the sweep stops Tidal's timer when the sitting owns it, and its time counted there; a timer it only carried on keeps going", async t => {
  const { tidal, db, clock, timer, tidalAccount, sitting, row } = await unit(t)
  const mine = await tidalAccount()
  const owner = sitting(mine.id, mine.topic)
  timer.start(owner, mine.id)
  assert.equal(await timer.activity(owner, mine.id), 'counting')
  assert.equal(row(owner).tidal_started, 1)
  db.run('update sittings set elapsed = 2400, active_at = ? where id = ?', clock.at + 40 * MINUTE, owner)

  clock.at += 40 * MINUTE + IDLE_MS
  assert.deepEqual(await sweepIdleSittings({ db, timer, now: clock.at }), [owner])
  assert.deepEqual([row(owner).ended, row(owner).seconds, row(owner).tidal, row(owner).tidal_started], [T0 + 40 * MINUTE, 2400, 'counted', 0])
  assert.equal(tidal.studyOf(mine.user.id).timer.active, false)
  assert.deepEqual(tidal.timerActions().filter(body => body.action !== 'activity').map(body => body.action), ['start', 'stop'])

  // Another account's sitting that carried on a timer it never started: the sweep finishes it and leaves the timer running.
  const theirs = await tidalAccount()
  tidal.startTimer(theirs.user.id, theirs.subject.id)
  const carried = sitting(theirs.id, theirs.topic)
  timer.start(carried, theirs.id)
  assert.equal(await timer.activity(carried, theirs.id), 'counting')
  assert.equal(row(carried).tidal_started, 0)
  clock.at += IDLE_MS
  assert.deepEqual(await sweepIdleSittings({ db, timer, now: clock.at }), [carried])
  assert.equal(row(carried).tidal, 'counted')
  assert.equal(tidal.studyOf(theirs.user.id).timer.active, true, 'not the sitting\'s to stop')
})

test("the sweep reads Tidal's timer before it stops it: one replaced in Tidal with no ping since is left running", async t => {
  const { tidal, db, clock, timer, tidalAccount, sitting, row } = await unit(t)
  const mine = await tidalAccount()
  const left = sitting(mine.id, mine.topic)
  timer.start(left, mine.id)
  assert.equal(await timer.activity(left, mine.id), 'counting')
  assert.equal(row(left).tidal_started, 1)
  // Left by Back at nine in the morning. At half past nine at night he studies on paper on Tidal's own timer, on the same
  // subject, and Blank hears nothing of it: no page is open to ping.
  clock.at += 12 * HOUR + 30 * MINUTE
  tidal.startTimer(mine.user.id, mine.subject.id, { detail: 'Paper' })
  assert.deepEqual(await sweepIdleSittings({ db, timer, now: clock.at }), [left])
  assert.deepEqual([row(left).ended, row(left).tidal, row(left).tidal_started], [T0, 'counted', 0])
  const now = tidal.studyOf(mine.user.id).timer
  assert.deepEqual([now.active, now.source, now.detail], [true, null, 'Paper'], 'his timer runs on')
  assert.deepEqual(tidal.timerActions().filter(body => body.action !== 'activity').map(body => body.action), ['start'])
})

test('a stop that failed at the finish is owed: the next hourly sweep makes it, for a day, and then gives it up', async t => {
  const { tidal, db, clock, timer, tidalAccount, sitting, row } = await unit(t)
  const mine = await tidalAccount()
  const actions = () => tidal.timerActions().filter(body => body.action !== 'activity').map(body => body.action)
  const owed = () => db.all('select subject from owed_stops where account_id = ?', mine.id).map(o => o.subject)
  const done = async s => {
    timer.start(s, mine.id)
    assert.equal(await timer.activity(s, mine.id), 'counting')
    db.run('update sittings set ended = ?, active_at = ? where id = ?', clock.at, clock.at, s)
    // Done while Tidal restarts: the finish stands, and the timer still runs.
    tidal.fail = 500
    assert.equal(await timer.end(s, mine.id, true), 'counted')
    tidal.fail = null
    assert.deepEqual(owed(), [mine.subject.id], 'the stop is owed, kept apart from the sitting')
    assert.equal(row(s).tidal_started, 0)
    assert.equal(tidal.studyOf(mine.user.id).timer.active, true)
  }
  const first = sitting(mine.id, mine.topic)
  await done(first)
  clock.at += HOUR
  assert.deepEqual(await sweepIdleSittings({ db, timer, now: clock.at }), [], 'nothing left open to finish')
  assert.equal(tidal.studyOf(mine.user.id).timer.active, false, 'the sweep made the stop')
  assert.deepEqual(owed(), [])
  assert.deepEqual(actions(), ['start', 'stop'])

  // Owed for more than a day: given up, and nothing is sent.
  const second = sitting(mine.id, mine.topic)
  await done(second)
  clock.at += 24 * HOUR + MINUTE
  const calls = tidal.seen.length
  await sweepIdleSittings({ db, timer, now: clock.at })
  assert.equal(tidal.seen.length, calls)
  assert.deepEqual(owed(), [], 'given up')
})

test("a stop that failed as a star was deleted is still owed: the sweep makes it while the timer is still Blank's own on that subject, and leaves one that is not", async t => {
  const { tidal, db, clock, timer, tidalAccount, sitting } = await unit(t)
  const mine = await tidalAccount()
  const other = tidal.addSubject(mine.user.id, { name: 'CSC2031 Security' })
  const subjectHere = db.get('select id from subjects where tidal_id = ?', mine.subject.id).id
  const actions = () => tidal.timerActions().filter(body => body.action !== 'activity').map(body => body.action)
  const owed = () => db.all('select subject from owed_stops where account_id = ?', mine.id).map(o => o.subject)
  const now = () => tidal.studyOf(mine.user.id).timer
  // A star whose sitting starts the timer, deleted as the route deletes one (the guarded stop first) while Tidal is down.
  const deletedWhileDown = async () => {
    const star = addTopic(db, mine.id, subjectHere)
    const s = sitting(mine.id, star)
    timer.start(s, mine.id)
    assert.equal(await timer.activity(s, mine.id), 'counting')
    tidal.fail = 'network'
    await timer.beforeDelete(star, mine.id)
    db.run('delete from topics where id = ? and account_id = ?', star, mine.id)
    tidal.fail = null
    assert.equal(db.get('select count(*) as n from sittings where id = ?', s).n, 0, 'the sitting went with its star')
    assert.deepEqual([now().active, now().source, now().subjectId], [true, 'blank', mine.subject.id], 'the stop did not reach Tidal')
    assert.deepEqual(owed(), [mine.subject.id], 'the stop is owed all the same')
  }

  // Tidal is up again by the sweep, and the timer is still Blank's own on that subject: stopped.
  await deletedWhileDown()
  clock.at += HOUR
  await sweepIdleSittings({ db, timer, now: clock.at })
  assert.equal(now().active, false, 'the sweep made the stop')
  assert.deepEqual(owed(), [])
  assert.deepEqual(actions(), ['start', 'stop'])

  // By the sweep, Tidal's own timer runs on the subject, or Blank's on another subject: left running, and the stop dropped.
  for (const [what, replace] of [
    ["Tidal's own on the subject", () => tidal.startTimer(mine.user.id, mine.subject.id, { detail: 'Paper' })],
    ["Blank's on another subject", () => tidal.startTimer(mine.user.id, other.id, { source: 'blank', detail: 'Hashing' })],
  ]) {
    tidal.timer(mine.user.id, 'blank', { action: 'stop' })
    await deletedWhileDown()
    replace()
    const before = { ...now() }
    clock.at += HOUR
    await sweepIdleSittings({ db, timer, now: clock.at })
    assert.deepEqual({ ...now() }, before, `${what} runs on`)
    assert.deepEqual(owed(), [], `${what}: nothing left owed`)
  }
  assert.deepEqual(actions(), ['start', 'stop', 'start', 'start'], 'no stop was sent for either')
})

test('the sweep runs a minute after the start and then every hour, never twice at once, and stops when told', async t => {
  logs(t)
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const settle = () => new Promise(resolve => setImmediate(resolve))
  // Stand-ins: each sweep finds one idle sitting, and its stop with Tidal waits until the test lets it go.
  let runs = 0
  let release = null
  const db = {
    // The sittings left open (the stops owed are none here).
    all: sql => {
      if (!/ended is null/.test(sql)) return []
      runs += 1
      return [{ id: runs, account_id: 1, elapsed: 0, last: 0 }]
    },
    run: () => ({ changes: 1 }),
  }
  const timer = { end: () => new Promise(resolve => (release = resolve)) }
  const stop = startIdleSweep({ db, timer })
  t.mock.timers.tick(MINUTE - 1)
  await settle()
  assert.equal(runs, 0, 'not before the first minute')
  t.mock.timers.tick(1)
  await settle()
  assert.equal(runs, 1)
  t.mock.timers.tick(3 * HOUR)
  await settle()
  assert.equal(runs, 1, 'the hours that passed while it waited on Tidal started no other')
  release('off')
  await settle()
  t.mock.timers.tick(HOUR)
  await settle()
  assert.equal(runs, 2)
  release('off')
  await settle()
  stop()
  t.mock.timers.tick(10 * HOUR)
  await settle()
  assert.equal(runs, 2, 'stopped')
})

test('a ping that lands while the sweep waits on Tidal wins: that sitting stays open; a finish Tidal never heard of is said as it is', async t => {
  const { db, clock, plainAccount, sitting, row, lines } = await unit(t)
  const a = plainAccount('a')
  const last = T0 - IDLE_MS
  const first = sitting(a.id, a.topic, { started: last - 2 * HOUR, active: last - HOUR, elapsed: 600 })
  const second = sitting(a.id, a.topic, { started: last - 2 * HOUR, active: last, elapsed: 900 })
  // While Tidal is asked about the first, someone comes back to the second.
  const timer = {
    end: async id => {
      if (id === first) db.run('update sittings set active_at = ?, elapsed = 960 where id = ?', clock.at, second)
      return 'off'
    },
  }
  assert.deepEqual(await sweepIdleSittings({ db, timer, now: clock.at }), [first])
  assert.deepEqual([row(first).ended, row(first).seconds], [last - HOUR, 600])
  assert.equal(row(second).ended, null, 'the ping won')
  assert.deepEqual(lines, ['Finished 1 sitting left with no activity for 12 hours.'])

  // Tidal can't be told: the sitting is finished all the same, and the log says that, not that it will be tried again.
  lines.length = 0
  clock.at += IDLE_MS + MINUTE
  const failing = { end: async () => { throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' }) } }
  assert.deepEqual(await sweepIdleSittings({ db, timer: failing, now: clock.at }), [second])
  assert.deepEqual([row(second).ended, row(second).seconds], [T0, 960])
  assert.deepEqual(lines, [
    "A sitting left open was finished, but Tidal's timer could not be stopped (ECONNREFUSED).",
    'Finished 1 sitting left with no activity for 12 hours.',
  ])
  assert.deepEqual(await sweepIdleSittings({ db, timer: failing, now: clock.at }), [], 'and not again')
})

/* ---------- The routes, on the real server ---------- */

let tidal
let blank
let cookie
before(async () => {
  tidal = await startFakeTidal()
  tidal.addAccount({ id: ADMIN_ID, username: 'nathaniel', displayName: 'Nathaniel' })
  blank = await startBlank({ BLANK_PREVIEW: '1' }, { tidal })
  cookie = await sampleSignIn(blank)
})
after(async () => {
  await blank?.stop()
  await tidal?.close()
})

const starNamed = async name => (await api(blank, cookie, 'GET', '/sky')).json.stars.find(s => s.name === name)
const topicOf = async id => (await api(blank, cookie, 'GET', `/topics/${id}`)).json
const ping = (id, body = {}, as = cookie) => api(blank, as, 'POST', `/sittings/${id}/activity`, body)
/** Moves a sitting's start and last activity back by `ms`, as that much time going by would. */
async function age(id, ms) {
  (await blank.db()).prepare('update sittings set started = started - ?, active_at = active_at - ? where id = ?').run(ms, ms, id)
}
const stored = async id => (await blank.db()).prepare('select elapsed, target, active_at, ended from sittings where id = ?').get(id)

test("activity stores the page's clock and target while the sitting is open; a finished sitting keeps what it had", async () => {
  const star = await starNamed('Heaps')
  const start = await api(blank, cookie, 'POST', '/sittings', { topicId: star.id, target: 80 })
  assert.equal(start.status, 201)
  const id = start.json.id
  const first = await stored(id)
  assert.deepEqual([first.elapsed, first.target], [0, 80])
  assert.ok(Math.abs(first.active_at - Date.now()) < 60_000, 'its start is its first activity')

  await age(id, 10 * MINUTE)
  assert.deepEqual((await ping(id, { seconds: 125, target: 90 })).json, { ok: true, tidal: 'off' })
  let now = await stored(id)
  assert.deepEqual([now.elapsed, now.target], [125, 90])
  assert.ok(Math.abs(now.active_at - Date.now()) < 60_000)
  // Each is optional: left out, it stays; target 0 turns go until off.
  await ping(id, { seconds: 130 })
  assert.deepEqual([(await stored(id)).elapsed, (await stored(id)).target], [130, 90])
  await ping(id, { target: 0 })
  assert.deepEqual([(await stored(id)).elapsed, (await stored(id)).target], [130, null])
  await ping(id, {})
  assert.equal((await stored(id)).elapsed, 130)
  // The clock is kept to the finish's 12 hours.
  await ping(id, { seconds: 50 * 3600, target: 100 })
  assert.deepEqual([(await stored(id)).elapsed, (await stored(id)).target], [12 * 3600, 100])
  await ping(id, { seconds: 140, target: 75 })

  assert.equal((await api(blank, cookie, 'POST', `/sittings/${id}/end`, { seconds: 150 })).status, 200)
  const ended = await stored(id)
  assert.equal((await ping(id, { seconds: 999, target: 10 })).status, 200)
  assert.deepEqual(await stored(id), ended, 'after the finish nothing changes')
})

test('activity takes whole seconds and a target from 1 to 100 (0 for none), each or neither: anything else is a 400 and changes nothing', async () => {
  const star = await starNamed('Hashing')
  const id = (await api(blank, cookie, 'POST', '/sittings', { topicId: star.id, target: 80 })).json.id
  await age(id, MINUTE)
  const before = await stored(id)
  const junk = [
    { seconds: -1 }, { seconds: 1.5 }, { seconds: 'ten' }, { seconds: '10' }, { seconds: null }, { seconds: true }, { seconds: false },
    { seconds: [] }, { seconds: [5] }, { seconds: {} },
    { target: 'x' }, { target: '80' }, { target: -5 }, { target: 101 }, { target: 80.5 }, { target: null }, { target: true },
    { target: false }, { target: [] }, { target: {} },
    // A good clock doesn't carry a bad target in with it, nor the other way round.
    { seconds: 60, target: null }, { seconds: null, target: 90 },
  ]
  for (const body of junk) assert.equal((await ping(id, body)).status, 400, JSON.stringify(body))
  const endless = await fetch(`${blank.base}/api/sittings/${id}/activity`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: '{"seconds":1e999}',
  })
  assert.equal(endless.status, 400, 'a clock past any number')
  for (const body of [null, [], 5, 'x', true]) assert.equal((await ping(id, body)).status, 400, `a body of ${JSON.stringify(body)}`)
  assert.deepEqual(await stored(id), before, 'nothing changed, not even when someone was last there')
  const other = await sampleSignIn(blank)
  assert.equal((await ping(id, { seconds: 60 }, other)).status, 404)
  assert.equal((await api(blank, other, 'GET', `/topics/${star.id}`)).status, 404)
  assert.equal((await api(blank, other, 'GET', '/home')).json.open, null)
  assert.equal((await stored(id)).elapsed, 0)
  await api(blank, cookie, 'POST', `/sittings/${id}/end`, { seconds: 10 })
})

test('every route that reads a body wants a JSON object: null, a list or a bare value is a 400, never a 500', async () => {
  const star = await starNamed('Heaps')
  const source = (await api(blank, cookie, 'GET', '/sources')).json.sources[0]
  const sitting = (await api(blank, cookie, 'POST', '/sittings', { topicId: star.id })).json.id
  const routes = [
    ['POST', '/sources'], ['PUT', `/sources/${source.id}`], ['POST', '/topics'], ['PUT', `/topics/${star.id}`], ['POST', '/sittings'],
    ['POST', `/sittings/${sitting}/activity`], ['POST', `/sittings/${sitting}/rounds`], ['POST', `/sittings/${sitting}/end`], ['POST', '/cards'],
  ]
  for (const [method, route] of routes) {
    for (const body of [null, [], 7, 'text']) {
      const res = await api(blank, cookie, method, route, body)
      assert.equal(res.status, 400, `${method} ${route} with ${JSON.stringify(body)}`)
      assert.equal(res.json.error, 'Expected a JSON object.', 'said as a sentence, ending with a full stop')
    }
  }
  assert.equal((await stored(sitting)).ended, null, 'the sitting is still open')
  await api(blank, cookie, 'POST', `/sittings/${sitting}/end`, { seconds: 1 })
})

test('a round saved carries the clock, kept as an activity keeps it; a bad clock saves nothing', async () => {
  const star = await starNamed('Asymptotic analysis')
  const points = (await topicOf(star.id)).topic.points
  const id = (await api(blank, cookie, 'POST', '/sittings', { topicId: star.id, target: 70 })).json.id
  await age(id, 30 * MINUTE)
  const results = Object.fromEntries(points.map(p => [p.id, 1]))
  const round = extra => api(blank, cookie, 'POST', `/sittings/${id}/rounds`, { kind: 'full', mode: 'typed', attempt: 'x', results, ...extra })
  const rounds = async () => (await topicOf(star.id)).open.rounds.length

  assert.equal((await round({ seconds: 1234 })).status, 201)
  let now = await stored(id)
  assert.deepEqual([now.elapsed, now.target], [1234, 70], 'the clock as it was at the save; the target as it was')
  assert.ok(Math.abs(now.active_at - Date.now()) < 60_000, 'and someone was there')
  assert.equal((await topicOf(star.id)).open.elapsed, 1234, 'so a sitting carried on resumes from it')
  // Left out, the clock stays as it was; kept to 12 hours.
  assert.equal((await round({})).status, 201)
  assert.equal((await stored(id)).elapsed, 1234)
  assert.equal((await round({ seconds: 50 * 3600 })).status, 201)
  assert.equal((await stored(id)).elapsed, 12 * 3600)
  // A bad clock is a 400, and the round isn't saved.
  const saved = await rounds()
  for (const seconds of [null, -1, 2.5, '60', true]) assert.equal((await round({ seconds })).status, 400, JSON.stringify(seconds))
  assert.equal(await rounds(), saved)
  assert.equal((await stored(id)).elapsed, 12 * 3600)
  await api(blank, cookie, 'POST', `/sittings/${id}/end`, { seconds: 1 })
})

test('a sitting starts with go until as an activity takes it: 1 to 100, or 0 or none given for none; anything else is a 400 that starts nothing', async () => {
  const star = await starNamed('Master theorem')
  const count = async () => (await blank.db()).prepare('select count(*) as n from sittings where topic_id = ?').get(star.id).n
  const start = body => api(blank, cookie, 'POST', '/sittings', { topicId: star.id, ...body })
  const before = await count()
  for (const target of [null, '80', '0', true, false, -1, 101, 80.5, [], {}]) {
    const res = await start({ target })
    assert.equal(res.status, 400, JSON.stringify(target))
    assert.equal(res.json.error, 'Expected a target from 1 to 100, or 0 for none.')
  }
  assert.equal(await count(), before, 'none of them started a sitting')
  for (const [body, target] of [[{}, null], [{ target: 0 }, null], [{ target: 1 }, 1], [{ target: 100 }, 100]]) {
    const res = await start(body)
    assert.equal(res.status, 201, JSON.stringify(body))
    assert.equal((await stored(res.json.id)).target, target, JSON.stringify(body))
    await api(blank, cookie, 'POST', `/sittings/${res.json.id}/end`, { seconds: 1 })
  }
})

test('a finish takes the clock in whole seconds, as an activity does: a bad or missing one is a 400 that finishes nothing', async () => {
  const star = await starNamed('Network flow')
  const id = (await api(blank, cookie, 'POST', '/sittings', { topicId: star.id })).json.id
  const end = body => api(blank, cookie, 'POST', `/sittings/${id}/end`, body)
  for (const body of [{}, { seconds: null }, { seconds: -1 }, { seconds: 2.5 }, { seconds: '60' }, { seconds: true }, { seconds: [] }, { seconds: {} }]) {
    const res = await end(body)
    assert.equal(res.status, 400, JSON.stringify(body))
    assert.equal(res.json.error, 'Expected the clock in whole seconds.')
  }
  assert.equal((await stored(id)).ended, null, 'still open')
  const done = await end({ seconds: 50 * 3600 })
  assert.equal(done.status, 200)
  assert.equal(done.json.seconds, 12 * 3600, 'kept to 12 hours')
  assert.notEqual((await stored(id)).ended, null)
})

test('every error the server words is a sentence ending with a full stop, fit to show as it is', async () => {
  const dir = new URL('../server/', import.meta.url)
  const source = fs.readdirSync(dir).filter(f => f.endsWith('.mjs')).map(f => fs.readFileSync(new URL(f, dir), 'utf8')).join('\n')
  const words = [...source.matchAll(/HttpError\(\d+, (['"`])(.*?)\1\)/g)].map(m => m[2])
  assert.ok(words.length > 30, `${words.length} found`)
  for (const said of words) assert.match(said, /[.?!]$/, said)
  assert.match(source, /status === 500 \? 'Something went wrong\.'/, 'a 500 too')
  // As they reach the page: a route that isn't there, a body that isn't JSON, a method a page can't use.
  assert.deepEqual((await api(blank, cookie, 'GET', '/nothing-here')).json, { error: 'Not found.' })
  const text = await fetch(`${blank.base}/api/sittings`, { method: 'POST', headers: { 'Content-Type': 'text/plain', Cookie: cookie }, body: 'x' })
  assert.deepEqual([text.status, await text.json()], [415, { error: 'Expected JSON.' }])
  const posted = await fetch(`${blank.base}/sky`, { method: 'POST', headers: { Cookie: cookie } })
  assert.deepEqual([posted.status, await posted.json()], [405, { error: 'Method not allowed.' }])
})

test('a topic opened again carries on its open sitting: its rounds so far with their marks, the clock and the target as last sent', async () => {
  const star = await starNamed('Dijkstra\'s algorithm')
  assert.equal((await topicOf(star.id)).open, null, 'nothing open yet')
  const points = (await topicOf(star.id)).topic.points
  const id = (await api(blank, cookie, 'POST', '/sittings', { topicId: star.id })).json.id
  let open = (await topicOf(star.id)).open
  assert.deepEqual([open.id, open.elapsed, open.target, open.tidal, open.rounds], [id, 0, null, 'off', []])

  const marks = Object.fromEntries(points.map((p, i) => [p.id, i === 0 ? 0 : 1]))
  assert.equal((await api(blank, cookie, 'POST', `/sittings/${id}/rounds`, { kind: 'full', mode: 'paper', attempt: 'x', results: marks })).status, 201)
  const missed = { [points[0].id]: 1 }
  assert.equal((await api(blank, cookie, 'POST', `/sittings/${id}/rounds`, { kind: 'missed', mode: 'typed', attempt: 'y', results: missed })).status, 201)
  await age(id, 20 * MINUTE)
  await ping(id, { seconds: 754, target: 90 })

  open = (await topicOf(star.id)).open
  assert.deepEqual([open.id, open.elapsed, open.target], [id, 754, 90])
  assert.ok(Math.abs(open.started - (Date.now() - 20 * MINUTE)) < 60_000)
  assert.deepEqual(open.rounds.map(r => [r.n, r.kind, r.mode, r.got, r.total]), [[1, 'full', 'paper', points.length - 1, points.length], [2, 'missed', 'typed', 1, 1]])
  assert.deepEqual(open.rounds[0].results, marks)
  assert.deepEqual(open.rounds[1].results, missed)
  assert.equal(JSON.stringify(open).includes('"attempt"'), false, 'the attempts stay on the server')

  // Tonight names it, the most recently active open sitting first.
  const home = (await api(blank, cookie, 'GET', '/home')).json
  assert.deepEqual(home.open, { topicId: star.id, name: "Dijkstra's algorithm" })

  await api(blank, cookie, 'POST', `/sittings/${id}/end`, { seconds: 800 })
  assert.equal((await topicOf(star.id)).open, null, 'finished, nothing to carry on')
  assert.equal((await api(blank, cookie, 'GET', '/home')).json.open, null)
})

test('Tonight names the open sitting active last; one with no activity for 12 hours is not carried on', async () => {
  const older = await starNamed('Greedy algorithms')
  const newer = await starNamed('Divide and conquer')
  const first = (await api(blank, cookie, 'POST', '/sittings', { topicId: older.id })).json.id
  const second = (await api(blank, cookie, 'POST', '/sittings', { topicId: newer.id })).json.id
  await age(first, 2 * HOUR)
  await age(second, HOUR)
  assert.deepEqual((await api(blank, cookie, 'GET', '/home')).json.open, { topicId: newer.id, name: 'Divide and conquer' })
  await ping(first, { seconds: 60 })
  assert.deepEqual((await api(blank, cookie, 'GET', '/home')).json.open, { topicId: older.id, name: 'Greedy algorithms' }, 'a ping makes it the latest')

  // Twelve hours since anyone was at either: neither is carried on, though the sweep has not finished them yet.
  await age(first, IDLE_MS)
  await age(second, IDLE_MS)
  assert.equal((await api(blank, cookie, 'GET', '/home')).json.open, null)
  assert.equal((await topicOf(older.id)).open, null)
  assert.equal((await topicOf(newer.id)).open, null)
  // A round saved is activity too.
  const points = (await topicOf(newer.id)).topic.points
  await api(blank, cookie, 'POST', `/sittings/${second}/rounds`, { kind: 'hints', mode: 'typed', results: Object.fromEntries(points.map(p => [p.id, 1])) })
  assert.equal((await topicOf(newer.id)).open.id, second)
  for (const id of [first, second]) await api(blank, cookie, 'POST', `/sittings/${id}/end`, { seconds: 1 })
})
