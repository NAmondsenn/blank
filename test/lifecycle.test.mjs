// What happens to an account after it signs in: its status from Tidal (at most once a minute, and only an explicit
// refusal signs it out), accounts Tidal has deleted (their rows and files go seven days later), and sample accounts (gone
// after a day). Units on a real database with the fake Tidal and a clock the test moves, then a few cases with the real
// server as a child process.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { startFakeTidal, APP_KEY } from './testing/fake-tidal.mjs'
import { ADMIN_ID, startBlank, signInAs, sampleSignIn, api } from './testing/rig.mjs'
import './testing/warnings.mjs'

process.env.TZ = 'Europe/London'
const { openDb } = await import('../server/db.mjs')
const { seedSample } = await import('../server/seed.mjs')
const { openAccounts } = await import('../server/accounts.mjs')
const { tidalClient } = await import('../server/tidal-client.mjs')
const { sweepDeletedAccounts, sweepSampleAccounts, startDeletedSweep, startSampleSweep, DELETE_AFTER_MS } = await import('../server/deleted.mjs')

const DAY = 24 * 60 * 60 * 1000
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const T0 = 1_800_000_000_000

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const sha = text => crypto.createHash('sha256').update(text).digest('base64url')

// What the code under test logs, collected for each test instead of printed, so a test can look at it.
const collected = new WeakMap()
function logs(t) {
  if (collected.has(t)) return collected.get(t)
  const lines = []
  const { log, error } = console
  console.log = (...args) => lines.push(args.join(' '))
  console.error = (...args) => lines.push(args.join(' '))
  t.after(() => {
    console.log = log
    console.error = error
  })
  collected.set(t, lines)
  return lines
}

/** The fake Tidal, a client for it, a fresh database and files folder, and openAccounts on a clock the test moves. */
async function unit(t, { adminId = ADMIN_ID, wrap = client => client, preview = false } = {}) {
  const lines = logs(t)
  const tidal = await startFakeTidal()
  t.after(() => tidal.close())
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blank-lifecycle-'))
  const db = openDb(dataDir)
  t.after(() => {
    db.raw.close()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })
  const filesDir = path.join(dataDir, 'files')
  fs.mkdirSync(filesDir, { recursive: true })
  const client = tidalClient({ url: tidal.url, appKey: APP_KEY })
  const clock = { at: T0 }
  const accounts = openAccounts(db, { adminId, client: wrap(client), filesDir, preview, now: () => clock.at })
  const asked = () => tidal.calls('/internal/account')
  /** Signs `id` in the way the callback does and returns the session token. */
  async function signIn(id) {
    const verifier = crypto.randomBytes(32).toString('base64url')
    const reply = await client.token(tidal.issueCode(id, sha(verifier)), verifier)
    assert.equal(reply.status, 200)
    return accounts.signedIn({ account: reply.body.account, grant: reply.body.grant })
  }
  const row = tidalId => db.get('select * from accounts where tidal_id = ?', tidalId)
  return { tidal, client, db, dataDir, filesDir, clock, accounts, asked, signIn, row, lines }
}

/** Whose session the token is, as the account's Tidal id (or 'sample'), or null. */
const whose = (accounts, token) => {
  const found = accounts.session(token)
  return found ? (found.account.tidal_id ?? 'sample') : null
}

/* ---------- Status from Tidal ---------- */

test('a check runs at most once a minute', async t => {
  const { tidal, clock, accounts, asked, signIn, row } = await unit(t)
  const user = tidal.addAccount()
  await signIn(user.id)
  const id = row(user.id).id
  const signedAt = clock.at
  await accounts.checkStatus(id)
  assert.equal(asked(), 0, 'the sign-in counted as a check')
  clock.at = signedAt + 59_999
  await accounts.checkStatus(id)
  assert.equal(asked(), 0)
  clock.at = signedAt + 60_000
  await accounts.checkStatus(id)
  assert.equal(asked(), 1)
  clock.at = signedAt + 60_000 + 59_999
  await accounts.checkStatus(id)
  assert.equal(asked(), 1, 'a check just made counts for a minute')
  clock.at = signedAt + 120_000
  await accounts.checkStatus(id)
  assert.equal(asked(), 2)
  assert.equal(row(user.id).checked_at, signedAt + 120_000)
})

test('two checks at once make one call, and a failed call also waits a minute', async t => {
  const { tidal, clock, accounts, asked, signIn, row, lines } = await unit(t)
  const user = tidal.addAccount()
  await signIn(user.id)
  const id = row(user.id).id
  clock.at += 2 * MINUTE
  await Promise.all([accounts.checkStatus(id), accounts.checkStatus(id), accounts.checkStatus(id)])
  assert.equal(asked(), 1)

  clock.at += 2 * MINUTE
  tidal.fail = 'network'
  await accounts.checkStatus(id)
  await accounts.checkStatus(id)
  assert.equal(asked(), 2, 'a network error is not asked again at once')
  clock.at += 2 * MINUTE
  await accounts.checkStatus(id)
  assert.equal(asked(), 3)
  assert.equal(lines.filter(line => line.startsWith('Tidal could not be reached to check an account')).length, 1, 'a long outage is one line')
  tidal.fail = null
  clock.at += 30_000
  await accounts.checkStatus(id)
  assert.equal(asked(), 3)
  clock.at += 30_000
  await accounts.checkStatus(id)
  assert.equal(asked(), 4)
})

test('a check is skipped for an account that is not there, a sample, one with no grant, or one that has ended', async t => {
  const { tidal, db, clock, accounts, asked, signIn, row } = await unit(t, { preview: true })
  const user = tidal.addAccount()
  await signIn(user.id)
  const sample = accounts.startSample(() => {})
  const sampleId = accounts.session(sample).account.id
  db.run('update accounts set checked_at = 0')
  clock.at += 5 * MINUTE
  for (const id of [999_999, -1, undefined, null, sampleId]) await accounts.checkStatus(id)
  accounts.endAccount(row(user.id).id, 'revoked')
  await accounts.checkStatus(row(user.id).id)
  const legacy = Number(db.run(`insert into accounts (username, display_name, created) values ('old', 'Old', 1)`).lastInsertRowid)
  await accounts.checkStatus(legacy)
  assert.equal(asked(), 0)
})

test('only revoked, declined and deleted end sessions, and only that account\'s', async t => {
  for (const reason of ['revoked', 'declined', 'deleted']) {
    const { tidal, clock, accounts, signIn, row } = await unit(t)
    const user = tidal.addAccount()
    const token = await signIn(user.id)
    const second = await signIn(user.id)
    const other = tidal.addAccount()
    const otherToken = await signIn(other.id)
    tidal.endGrants(user.id, reason)
    clock.at += 2 * MINUTE
    await accounts.checkStatus(row(user.id).id)
    assert.equal(whose(accounts, token), null, reason)
    assert.equal(whose(accounts, second), null, `${reason}: every device`)
    const ended = row(user.id)
    assert.equal(ended.grant, null, reason)
    assert.equal(ended.ended_reason, reason)
    assert.equal(ended.ended_at, clock.at)
    assert.equal(ended.status, reason === 'declined' ? 'declined' : 'approved')
    assert.equal(whose(accounts, otherToken), other.id, `${reason}: another account is not touched`)
    assert.ok(row(other.id).grant)
  }
})

test('an error, a timeout, an unknown grant, a waiting account or nonsense from Tidal changes nothing', async t => {
  // What the fake can give.
  for (const [name, arrange] of [
    ['a network error', tidal => (tidal.fail = 'network')],
    ['a 500', tidal => (tidal.fail = 500)],
    ['a 502', tidal => (tidal.fail = 502)],
    ['a 403 with no reason', tidal => (tidal.fail = 403)],
    ['a 401', tidal => (tidal.fail = 401)],
  ]) {
    const { tidal, clock, accounts, signIn, row, asked } = await unit(t)
    const user = tidal.addAccount()
    const token = await signIn(user.id)
    arrange(tidal)
    clock.at += 2 * MINUTE
    await accounts.checkStatus(row(user.id).id)
    assert.equal(asked(), 1, name)
    assert.equal(whose(accounts, token), user.id, name)
    assert.ok(row(user.id).grant, name)
    assert.equal(row(user.id).ended_reason, null, name)
  }

  // A grant Tidal never made is its 401 unknown_grant.
  {
    const { tidal, clock, accounts, row } = await unit(t)
    const user = tidal.addAccount()
    const token = accounts.signedIn({ account: user, grant: crypto.randomBytes(32).toString('base64url') })
    clock.at += 2 * MINUTE
    await accounts.checkStatus(row(user.id).id)
    assert.equal(whose(accounts, token), user.id, 'unknown_grant')
  }

  // A waiting account is a 200 and keeps its session.
  {
    const { tidal, clock, accounts, signIn, row } = await unit(t)
    const user = tidal.addAccount({ status: 'pending' })
    const token = await signIn(user.id)
    clock.at += 2 * MINUTE
    await accounts.checkStatus(row(user.id).id)
    assert.equal(whose(accounts, token), user.id, 'pending')
    assert.equal(row(user.id).status, 'pending')
  }

  // A Tidal that takes the connection and never answers: the client's timeout.
  {
    const hang = http.createServer(() => {})
    await new Promise(resolve => hang.listen(0, '127.0.0.1', resolve))
    t.after(() => {
      hang.closeAllConnections()
      hang.close()
    })
    const slow = tidalClient({ url: `http://127.0.0.1:${hang.address().port}`, appKey: APP_KEY, timeoutMs: 200 })
    const { tidal, clock, accounts, signIn, row } = await unit(t, { wrap: () => ({ account: grant => slow.account(grant) }) })
    const user = tidal.addAccount()
    const token = await signIn(user.id)
    clock.at += 2 * MINUTE
    await accounts.checkStatus(row(user.id).id)
    assert.equal(whose(accounts, token), user.id, 'a timeout')
    assert.equal(row(user.id).checked_at, clock.at, 'a timeout counts as a check')
  }

  // Replies the fake cannot give.
  const odd = [
    { status: 403, body: { error: 'grant_ended', reason: 'pending' } },
    { status: 403, body: { error: 'grant_ended', reason: 'expired' } },
    { status: 403, body: { error: 'grant_ended' } },
    { status: 403, body: { error: 'something_else', reason: 'revoked' } },
    { status: 403, body: null },
    { status: 200, body: null },
    { status: 200, body: { account: null } },
    { status: 200, body: { account: { id: 'not-a-uuid', username: 'x', displayName: 'x', status: 'approved', role: 'user' } } },
    { status: 200, body: { account: { id: crypto.randomUUID(), username: 'x', displayName: 'x', status: 'approved', role: 'user' } } },
    { status: 200, body: { account: { id: 'SAME', username: 'x', displayName: 'x', status: 'declined', role: 'user' } } },
    { status: 200, body: { account: { id: 'SAME', username: 'x', displayName: 'x', status: 'banned', role: 'user' } } },
    { status: 200, body: { account: { id: 'SAME', username: 'x'.repeat(201), displayName: 'x', status: 'approved', role: 'user' } } },
    { status: 204, body: null },
    { status: 429, body: {} },
    new Error('boom'),
  ]
  for (const reply of odd) {
    let tidalId
    const stub = () => ({
      account: async () => {
        if (reply instanceof Error) throw reply
        const body = reply.body?.account?.id === 'SAME' ? { account: { ...reply.body.account, id: tidalId } } : reply.body
        return { status: reply.status, body }
      },
    })
    const { clock, accounts, row } = await unit(t, { wrap: stub })
    tidalId = crypto.randomUUID()
    const token = accounts.signedIn({ account: { id: tidalId, username: 'u', displayName: 'U', status: 'approved', role: 'user' }, grant: 'g'.repeat(43) })
    clock.at += 2 * MINUTE
    await accounts.checkStatus(row(tidalId).id)
    const label = JSON.stringify(reply instanceof Error ? 'throws' : reply).slice(0, 80)
    assert.equal(whose(accounts, token), tidalId, label)
    const kept = row(tidalId)
    assert.deepEqual([kept.status, kept.username, kept.grant, kept.ended_reason], ['approved', 'u', 'g'.repeat(43), null], label)
  }
})

test("Tidal's answer updates the account's names, status and role", async t => {
  const { tidal, clock, accounts, signIn, row } = await unit(t)
  const user = tidal.addAccount({ username: 'sam', displayName: 'Sam' })
  const token = await signIn(user.id)
  const grant = row(user.id).grant
  Object.assign(tidal.accounts.get(user.id), { displayName: 'Samantha', username: 'samantha', status: 'pending', role: 'admin' })
  clock.at += 2 * MINUTE
  await accounts.checkStatus(row(user.id).id)
  const entry = row(user.id)
  assert.deepEqual([entry.display_name, entry.username, entry.status, entry.role], ['Samantha', 'samantha', 'pending', 'admin'])
  assert.equal(entry.checked_at, clock.at)
  assert.equal(entry.grant, grant, 'the grant is kept')
  assert.equal(whose(accounts, token), user.id)
  // What the page is told: Tidal's word for the role does not make an admin here.
  assert.deepEqual(accounts.publicAccount(entry), { id: user.id, username: 'samantha', displayName: 'Samantha', status: 'pending', role: 'user' })
})

test('a reply for a grant the account no longer holds is ignored', async t => {
  // A check is in flight; the person signs in again meanwhile (a new grant). The old grant's refusal must not end the new sign-in.
  const slowly = client => ({
    account: async grant => {
      const reply = await client.account(grant)
      await sleep(150)
      return reply
    },
  })
  const { tidal, clock, accounts, signIn, row } = await unit(t, { wrap: slowly })
  const user = tidal.addAccount()
  await signIn(user.id)
  tidal.endGrants(user.id, 'revoked')
  clock.at += 2 * MINUTE
  const check = accounts.checkStatus(row(user.id).id)
  await sleep(30)
  const token = await signIn(user.id)
  await check
  assert.equal(row(user.id).ended_reason, null, 'the new sign-in was not ended by the old grant')
  assert.ok(row(user.id).grant)
  assert.equal(whose(accounts, token), user.id)
})

/* ---------- Deleted accounts ---------- */

/** Gives the account the sample sky (rows in every table) and two uploaded files; returns the files' names. */
function withData({ db, filesDir }, accountId, at = T0) {
  seedSample(db, accountId, at)
  const subject = db.get('select id from subjects where account_id = ? limit 1', accountId).id
  db.run(`insert into cards (account_id, subject_id, front, back, created) values (?, ?, 'f', 'b', ?)`, accountId, subject, at)
  const names = [`${accountId}-${crypto.randomBytes(12).toString('hex')}.pdf`, `${accountId}-${crypto.randomBytes(12).toString('hex')}.jpg`]
  for (const name of names) fs.writeFileSync(path.join(filesDir, name), `file of ${accountId}`)
  return names
}

const TABLES = ['subjects', 'exams', 'sources', 'topics', 'sittings', 'cards', 'sessions']
/** How many rows of each table belong to the account, rounds through its sittings. */
function rowsOf(db, accountId) {
  const counts = Object.fromEntries(TABLES.map(table => [table, db.get(`select count(*) as n from ${table} where account_id = ?`, accountId).n]))
  counts.rounds = db.get('select count(*) as n from rounds r join sittings s on s.id = r.sitting_id where s.account_id = ?', accountId).n
  counts.account = db.get('select count(*) as n from accounts where id = ?', accountId).n
  return counts
}
const filesOf = (filesDir, accountId) => fs.readdirSync(filesDir).filter(name => name.startsWith(`${accountId}-`)).sort()

test('six days after deletion: signed out, rows and files kept', async t => {
  const rig = await unit(t)
  const { tidal, client, db, filesDir, accounts, signIn, row } = rig
  const user = tidal.addAccount()
  const token = await signIn(user.id)
  const id = row(user.id).id
  const names = withData(rig, id)
  const before = rowsOf(db, id)
  tidal.deleted.push({ id: user.id, deletedAt: T0 - 6 * DAY })
  assert.deepEqual(await sweepDeletedAccounts({ client, accounts, adminId: ADMIN_ID, now: T0 }), [])
  assert.equal(whose(accounts, token), null)
  const ended = row(user.id)
  assert.equal(ended.grant, null)
  assert.equal(ended.ended_reason, 'deleted')
  assert.equal(ended.deleted_at, T0 - 6 * DAY)
  assert.deepEqual(rowsOf(db, id), { ...before, sessions: 0 })
  assert.ok(before.topics > 0 && before.rounds > 0)
  assert.deepEqual(filesOf(filesDir, id), names.sort())
  // An hour later the same list changes nothing.
  assert.deepEqual(await sweepDeletedAccounts({ client, accounts, adminId: ADMIN_ID, now: T0 + 3_600_000 }), [])
  assert.deepEqual(rowsOf(db, id), { ...before, sessions: 0 })
  assert.deepEqual(filesOf(filesDir, id), names.sort())
})

test("seven days after deletion: the account's rows and files go, and nobody else's", async t => {
  const rig = await unit(t)
  const { tidal, client, db, filesDir, accounts, signIn, row } = rig
  const user = tidal.addAccount()
  await signIn(user.id)
  const id = row(user.id).id
  withData(rig, id)
  const other = tidal.addAccount()
  const otherToken = await signIn(other.id)
  const otherId = row(other.id).id
  const otherNames = withData(rig, otherId)
  const otherRows = rowsOf(db, otherId)
  assert.equal(DELETE_AFTER_MS, 7 * DAY)
  tidal.deleted.push({ id: user.id, deletedAt: T0 - 7 * DAY })
  assert.deepEqual(await sweepDeletedAccounts({ client, accounts, adminId: ADMIN_ID, now: T0 }), [user.id])
  assert.deepEqual(rowsOf(db, id), { subjects: 0, exams: 0, sources: 0, topics: 0, sittings: 0, cards: 0, sessions: 0, rounds: 0, account: 0 })
  assert.deepEqual(filesOf(filesDir, id), [])
  assert.deepEqual(rowsOf(db, otherId), otherRows, "another account's rows are untouched")
  assert.deepEqual(filesOf(filesDir, otherId), otherNames.sort(), "and its files")
  assert.equal(whose(accounts, otherToken), other.id)
})

test('a millisecond short of seven days keeps the data; an ISO time counts the same', async t => {
  const rig = await unit(t)
  const { tidal, db, accounts, signIn, row } = rig
  const a = tidal.addAccount()
  const b = tidal.addAccount()
  for (const user of [a, b]) {
    await signIn(user.id)
    withData(rig, row(user.id).id)
  }
  // The real Tidal sends milliseconds; an ISO string is accepted too, which the fake does not send, so a stub gives the list.
  const listed = [{ id: a.id, deletedAt: T0 - 7 * DAY + 1 }, { id: b.id, deletedAt: new Date(T0 - 7 * DAY).toISOString() }]
  const stub = { deletedAccounts: async () => ({ status: 200, body: { accounts: listed } }) }
  assert.deepEqual(await sweepDeletedAccounts({ client: stub, accounts, adminId: ADMIN_ID, now: T0 }), [b.id])
  assert.ok(rowsOf(db, row(a.id).id).topics > 0)
  assert.equal(row(b.id), undefined)
})

test("the admin's data is never removed, nor the admin's sessions ended", async t => {
  const rig = await unit(t)
  const { tidal, client, db, filesDir, accounts, signIn, row } = rig
  tidal.addAccount({ id: ADMIN_ID, username: 'nathaniel', role: 'admin' })
  const token = await signIn(ADMIN_ID)
  const id = row(ADMIN_ID).id
  const names = withData(rig, id)
  const before = rowsOf(db, id)
  for (const age of [0, 3 * DAY, 30 * DAY]) {
    tidal.deleted.length = 0
    tidal.deleted.push({ id: ADMIN_ID, deletedAt: T0 - age })
    assert.deepEqual(await sweepDeletedAccounts({ client, accounts, adminId: ADMIN_ID, now: T0 }), [], `${age / DAY} days`)
  }
  assert.deepEqual(rowsOf(db, id), before)
  assert.deepEqual(filesOf(filesDir, id), names.sort())
  assert.equal(whose(accounts, token), ADMIN_ID)
  assert.equal(row(ADMIN_ID).ended_reason, null)
})

test('an entry whose id is not a lowercase UUID touches nothing, even one that looks like a row id', async t => {
  const rig = await unit(t, { preview: true })
  const { tidal, client, db, filesDir, accounts, signIn, row } = rig
  const user = tidal.addAccount()
  const token = await signIn(user.id)
  const id = row(user.id).id
  const names = withData(rig, id)
  const sample = accounts.startSample(sampleId => withData(rig, sampleId))
  const sampleId = accounts.session(sample).account.id
  const before = rowsOf(db, id)
  const sampleBefore = rowsOf(db, sampleId)
  const ids = [id, String(id), `${id}`, 'sample-2', `sample-${id}`, '..', '', ' ', user.id.toUpperCase(), `${user.id} `, `${user.id}/..`, null, {}, ['x'], true]
  tidal.deleted.push(...ids.map(each => ({ id: each, deletedAt: T0 - 30 * DAY })))
  assert.deepEqual(await sweepDeletedAccounts({ client, accounts, adminId: ADMIN_ID, now: T0 }), [])
  assert.deepEqual(rowsOf(db, id), before)
  assert.deepEqual(filesOf(filesDir, id), names.sort())
  assert.equal(whose(accounts, token), user.id)
  assert.ok(accounts.session(sample), 'the sample account is untouched too')
  assert.deepEqual(rowsOf(db, sampleId), sampleBefore)
})

test('an entry whose time is unusable or cannot be right is skipped and logged, a count of seconds included', async t => {
  const rig = await unit(t)
  const { tidal, db, accounts, signIn, row, lines } = rig
  const user = tidal.addAccount()
  const token = await signIn(user.id)
  const id = row(user.id).id
  withData(rig, id)
  const before = rowsOf(db, id)
  const unusable = [
    undefined, null, 'soon', NaN, {}, -1e15, '', 0, '2026-13-45T99:00:00Z',
    Math.floor((T0 - 30 * DAY) / 1000), // seconds, not milliseconds: read as milliseconds it is January 1970
    Date.UTC(2026, 0, 1) - 1, // before 2026
    new Date(Date.UTC(2025, 11, 31)).toISOString(),
    T0 + DAY + 1, // more than a day ahead of this server's clock
    new Date(T0 + 2 * DAY).toISOString(),
  ]
  // Handed to the sweep as they are (the fake's own 90-day filter would drop most of them before the sweep saw them).
  const listing = (deletedAt, tidalId = user.id) => ({ deletedAccounts: async () => ({ status: 200, body: { accounts: [{ id: tidalId, deletedAt }] } }) })
  for (const deletedAt of unusable) {
    assert.deepEqual(await sweepDeletedAccounts({ client: listing(deletedAt), accounts, adminId: ADMIN_ID, now: T0 }), [], String(deletedAt))
  }
  assert.deepEqual(rowsOf(db, id), before)
  assert.equal(whose(accounts, token), user.id, 'not even signed out')
  // Logged once for the account, however many sweeps (Tidal lists an entry for 90 days, and the sweep runs hourly) ...
  assert.deepEqual(lines.filter(line => line.includes('skipped')), [`Tidal listed a deleted account (${user.id}) with a time that can't be right; it was skipped.`])
  // ... and not at all for an account that never signed in to Blank.
  const stranger = crypto.randomUUID()
  assert.deepEqual(await sweepDeletedAccounts({ client: listing(Math.floor(T0 / 1000), stranger), accounts, adminId: ADMIN_ID, now: T0 }), [])
  assert.equal(lines.filter(line => line.includes(stranger)).length, 0)
  // The edges that are usable: a day ahead (clocks differ a little) signs it out and keeps its data; the start of 2026 is
  // long enough ago to remove it.
  assert.deepEqual(await sweepDeletedAccounts({ client: listing(T0 + DAY), accounts, adminId: ADMIN_ID, now: T0 }), [])
  assert.equal(whose(accounts, token), null)
  assert.ok(rowsOf(db, id).topics > 0)
  assert.deepEqual(await sweepDeletedAccounts({ client: listing(Date.UTC(2026, 0, 1)), accounts, adminId: ADMIN_ID, now: T0 }), [user.id])
})

test('Tidal unreachable or answering oddly: nothing is removed', async t => {
  const rig = await unit(t)
  const { tidal, client, db, accounts, signIn, row } = rig
  const user = tidal.addAccount()
  const token = await signIn(user.id)
  const id = row(user.id).id
  withData(rig, id)
  tidal.deleted.push({ id: user.id, deletedAt: T0 - 30 * DAY })
  const before = rowsOf(db, id)
  for (const fail of ['network', 500, 502, 401, 403, 404]) {
    tidal.fail = fail
    assert.deepEqual(await sweepDeletedAccounts({ client, accounts, adminId: ADMIN_ID, now: T0 }), [], String(fail))
  }
  tidal.fail = null
  for (const reply of [{ status: 200, body: null }, { status: 200, body: {} }, { status: 200, body: { accounts: 'all' } }, { status: 500, body: { accounts: [{ id: user.id, deletedAt: 1 }] } }]) {
    const stub = { deletedAccounts: async () => reply }
    assert.deepEqual(await sweepDeletedAccounts({ client: stub, accounts, adminId: ADMIN_ID, now: T0 }), [], JSON.stringify(reply))
  }
  const throwing = { deletedAccounts: async () => { throw new Error('boom') } }
  assert.deepEqual(await sweepDeletedAccounts({ client: throwing, accounts, adminId: ADMIN_ID, now: T0 }), [])
  assert.deepEqual(rowsOf(db, id), before)
  assert.equal(whose(accounts, token), user.id)
  // And with Tidal back, the same list does remove it.
  assert.deepEqual(await sweepDeletedAccounts({ client, accounts, adminId: ADMIN_ID, now: T0 }), [user.id])
})

test('when a file cannot be removed the account stays, signed out, for the next hour to try again', async t => {
  if (process.getuid?.() === 0) return t.skip('running as root, which ignores folder modes')
  const rig = await unit(t)
  const { tidal, client, filesDir, accounts, signIn, row } = rig
  const a = tidal.addAccount()
  const b = tidal.addAccount()
  for (const user of [a, b]) {
    await signIn(user.id)
    withData(rig, row(user.id).id)
  }
  tidal.deleted.push({ id: a.id, deletedAt: T0 - 8 * DAY }, { id: b.id, deletedAt: T0 - 8 * DAY })
  fs.chmodSync(filesDir, 0o500)
  try {
    assert.deepEqual(await sweepDeletedAccounts({ client, accounts, adminId: ADMIN_ID, now: T0 }), [])
  } finally {
    fs.chmodSync(filesDir, 0o700)
  }
  assert.ok(row(a.id), 'still known, so the next hour tries again')
  assert.equal(row(a.id).ended_reason, 'deleted')
  assert.deepEqual((await sweepDeletedAccounts({ client, accounts, adminId: ADMIN_ID, now: T0 + 3_600_000 })).sort(), [a.id, b.id].sort())
  assert.equal(row(a.id), undefined)
})

test('an account already removed is listed for 90 days and is neither returned nor logged again', async t => {
  const rig = await unit(t)
  const { tidal, client, accounts, signIn, row, lines } = rig
  const user = tidal.addAccount()
  await signIn(user.id)
  withData(rig, row(user.id).id)
  tidal.deleted.push({ id: user.id, deletedAt: T0 - 8 * DAY })
  assert.deepEqual(await sweepDeletedAccounts({ client, accounts, adminId: ADMIN_ID, now: T0 }), [user.id])
  assert.deepEqual(lines, [`Removed the data of a deleted account (${user.id}).`])
  lines.length = 0
  for (let hour = 1; hour <= 5; hour++) {
    assert.deepEqual(await sweepDeletedAccounts({ client, accounts, adminId: ADMIN_ID, now: T0 + hour * 3_600_000 }), [])
  }
  assert.deepEqual(lines, [], 'nothing logged for an account that is already gone')
})

test('both sweeps run a minute after the start and then every hour, and stop when told', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  // The sweeps' work is asynchronous: let it finish before the clock moves on.
  const settle = () => new Promise(resolve => setImmediate(resolve))
  let deleted = 0
  let samples = 0
  const client = { deletedAccounts: async () => { deleted += 1; return { status: 200, body: { accounts: [] } } } }
  const stopDeleted = startDeletedSweep({ client, accounts: {}, adminId: ADMIN_ID })
  const stopSamples = startSampleSweep({ accounts: { expiredSamples: () => { samples += 1; return [] } } })
  const ran = () => [deleted, samples]
  t.mock.timers.tick(MINUTE - 1)
  await settle()
  assert.deepEqual(ran(), [0, 0], 'not before the first minute')
  t.mock.timers.tick(1)
  await settle()
  assert.deepEqual(ran(), [1, 1])
  t.mock.timers.tick(HOUR - 1)
  await settle()
  assert.deepEqual(ran(), [1, 1], 'not again before the hour')
  t.mock.timers.tick(1)
  await settle()
  assert.deepEqual(ran(), [2, 2])
  t.mock.timers.tick(HOUR)
  await settle()
  assert.deepEqual(ran(), [3, 3])
  stopDeleted()
  stopSamples()
  t.mock.timers.tick(10 * HOUR)
  await settle()
  assert.deepEqual(ran(), [3, 3], 'stopped')
})

test('a slow sweep is never run twice at once', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const settle = () => new Promise(resolve => setImmediate(resolve))
  let calls = 0
  let release
  const client = { deletedAccounts: () => { calls += 1; return new Promise(resolve => (release = () => resolve({ status: 200, body: { accounts: [] } }))) } }
  const stop = startDeletedSweep({ client, accounts: {}, adminId: ADMIN_ID })
  t.after(stop)
  t.mock.timers.tick(MINUTE)
  await settle()
  t.mock.timers.tick(3 * HOUR)
  await settle()
  assert.equal(calls, 1, 'the hours that passed while it ran did not start another')
  release()
  await settle()
  t.mock.timers.tick(HOUR)
  await settle()
  assert.equal(calls, 2)
})

test('the sweeps never keep a process alive, before their first run or after it', async () => {
  const deleted = JSON.stringify(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'deleted.mjs'))
  const sweeps = waits => `
    import { startDeletedSweep, startSampleSweep } from ${deleted}
    startDeletedSweep({ client: { deletedAccounts: async () => ({ status: 500, body: null }) }, accounts: {}, adminId: 'x'${waits} })
    startSampleSweep({ accounts: { expiredSamples: () => [] }${waits} })
  `
  const cases = {
    // Nothing else to do: it exits while the first wait (a minute) is still to come.
    'waiting for the first run': sweeps(''),
    // Held open a moment, so the first runs happen and the repeating timers exist before only the sweeps are left.
    'after the first run': `${sweeps(', firstMs: 10, everyMs: 30')}\n    setTimeout(() => {}, 200)`,
  }
  for (const [name, script] of Object.entries(cases)) {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] })
    // It exits at once; the 20 seconds are only room for a busy machine to start it.
    let timer
    const code = await Promise.race([
      new Promise(resolve => child.on('exit', resolve)),
      new Promise(resolve => (timer = setTimeout(() => resolve('still running'), 20_000))),
    ])
    clearTimeout(timer)
    child.kill('SIGKILL')
    assert.equal(code, 0, name)
  }
})

/* ---------- Sample accounts ---------- */

test('a sample account and its files go a day after it was made, not before, and nothing else does', async t => {
  const rig = await unit(t, { preview: true })
  const { tidal, db, filesDir, clock, accounts, signIn, row } = rig
  const user = tidal.addAccount()
  const token = await signIn(user.id)
  const userId = row(user.id).id
  const userNames = withData(rig, userId)
  const userRows = rowsOf(db, userId)
  const sample = accounts.startSample(id => seedSample(db, id, clock.at))
  const sampleId = accounts.session(sample).account.id
  const names = [`${sampleId}-${crypto.randomBytes(12).toString('hex')}.pdf`]
  fs.writeFileSync(path.join(filesDir, names[0]), 'sample file')
  assert.ok(rowsOf(db, sampleId).topics > 0)

  assert.deepEqual(sweepSampleAccounts({ accounts, now: clock.at + DAY - 1 }), [])
  assert.ok(rowsOf(db, sampleId).topics > 0)
  assert.deepEqual(sweepSampleAccounts({ accounts, now: clock.at + DAY }), [sampleId])
  assert.deepEqual(rowsOf(db, sampleId), { subjects: 0, exams: 0, sources: 0, topics: 0, sittings: 0, cards: 0, sessions: 0, rounds: 0, account: 0 })
  assert.deepEqual(filesOf(filesDir, sampleId), [])
  assert.deepEqual(rowsOf(db, userId), userRows)
  assert.deepEqual(filesOf(filesDir, userId), userNames.sort())
  assert.equal(whose(accounts, token), user.id)
})

test('a sample session ends a day after the account was made, even before the sweep, and outside the preview at once', async t => {
  const { clock, accounts } = await unit(t, { preview: true })
  const token = accounts.startSample(() => {})
  const id = accounts.session(token).account.id
  assert.equal(accounts.publicAccount(accounts.session(token).account).id, `sample-${id}`)
  assert.equal(accounts.live(id), true)
  clock.at += DAY - 1
  assert.ok(accounts.session(token))
  clock.at += 1
  assert.equal(accounts.session(token), null)
  assert.equal(accounts.live(id), false)

  const outside = await unit(t, { preview: false })
  const kept = outside.accounts.startSample(() => {})
  assert.equal(outside.accounts.session(kept), null)
})

test('an account that has ended or gone is not live, so nothing can be written for it', async t => {
  const { tidal, accounts, signIn, row } = await unit(t)
  const user = tidal.addAccount()
  await signIn(user.id)
  const id = row(user.id).id
  assert.equal(accounts.live(id), true)
  accounts.endAccount(id, 'revoked')
  assert.equal(accounts.live(id), false)
  await signIn(user.id)
  assert.equal(accounts.live(id), true, 'signing in again brings it back')
  accounts.removeAccount(id)
  assert.equal(accounts.live(id), false)
  assert.equal(accounts.live(999_999), false)
})

/* ---------- The real server ---------- */

async function started(t, env = {}) {
  const tidal = await startFakeTidal()
  t.after(() => tidal.close())
  tidal.addAccount({ id: ADMIN_ID, username: 'nathaniel', displayName: 'Nathaniel', role: 'admin' })
  const blank = await startBlank(env, { tidal })
  t.after(() => blank.stop())
  return { tidal, blank }
}

/** Makes every account's last check two minutes old, so the next request starts one. */
async function ageChecks(blank) {
  const db = await blank.db()
  db.prepare('update accounts set checked_at = checked_at - ?').run(2 * MINUTE)
}

test("Tidal's answer reaches the server: the account is updated and a waiting account is held", async t => {
  const { tidal, blank } = await started(t)
  const user = tidal.addAccount({ username: 'sam', displayName: 'Sam' })
  const cookie = await signInAs(blank, tidal, user.id)
  assert.equal((await api(blank, cookie, 'GET', '/home')).status, 200)
  Object.assign(tidal.accounts.get(user.id), { displayName: 'Samantha', status: 'pending' })
  await ageChecks(blank)
  const me = await api(blank, cookie, 'GET', '/me')
  assert.equal(me.json.account.status, 'pending')
  assert.equal(me.json.account.displayName, 'Samantha')
  assert.equal((await api(blank, cookie, 'GET', '/home')).status, 403)
  assert.equal(tidal.calls('/internal/account'), 1)
  // Approved again: the next due check lets it in.
  tidal.accounts.get(user.id).status = 'approved'
  await ageChecks(blank)
  assert.equal((await api(blank, cookie, 'GET', '/me')).json.account.status, 'approved')
  assert.equal((await api(blank, cookie, 'GET', '/home')).status, 200)
})

test('a revoked account is signed out at the next /api/me on every device, and its data routes answer 401', async t => {
  const { tidal, blank } = await started(t)
  const user = tidal.addAccount()
  const cookie = await signInAs(blank, tidal, user.id)
  const second = await signInAs(blank, tidal, user.id)
  const admin = await signInAs(blank, tidal, ADMIN_ID)
  tidal.endGrants(user.id, 'revoked')
  // Not due yet: nothing is asked and nothing changes.
  assert.equal((await api(blank, cookie, 'GET', '/me')).json.account.id, user.id)
  assert.equal(tidal.calls('/internal/account'), 0)
  await ageChecks(blank)
  const me = await api(blank, cookie, 'GET', '/me')
  assert.equal(me.status, 200)
  assert.equal(me.json.account, null)
  assert.equal((await api(blank, second, 'GET', '/me')).json.account, null, 'every device of the account')
  assert.equal((await api(blank, cookie, 'GET', '/home')).status, 401)
  assert.equal((await api(blank, admin, 'GET', '/me')).json.account.id, ADMIN_ID, "another account's session is untouched")
})

test('a data request starts a due check without waiting for it', async t => {
  const { tidal, blank } = await started(t)
  const user = tidal.addAccount()
  const cookie = await signInAs(blank, tidal, user.id)
  await ageChecks(blank)
  assert.equal((await api(blank, cookie, 'GET', '/sky')).status, 200)
  for (let i = 0; i < 50 && tidal.calls('/internal/account') === 0; i++) await sleep(100)
  assert.equal(tidal.calls('/internal/account'), 1)
})

test('sessions keep working while Tidal is down or failing, and the log never holds the grant', async t => {
  const { tidal, blank } = await started(t)
  const user = tidal.addAccount({ displayName: 'Sam' })
  const cookie = await signInAs(blank, tidal, user.id)
  const db = await blank.db()
  const grant = db.prepare('select "grant" from accounts where tidal_id = ?').get(user.id).grant
  for (const fail of ['network', 500, 502]) {
    tidal.fail = fail
    await ageChecks(blank)
    const me = await api(blank, cookie, 'GET', '/me')
    assert.equal(me.json.account.id, user.id, String(fail))
    assert.equal(me.json.account.displayName, 'Sam')
    assert.equal((await api(blank, cookie, 'GET', '/home')).status, 200, String(fail))
  }
  tidal.fail = null
  assert.equal(tidal.calls('/internal/account'), 3, 'it did ask each time')
  assert.ok(!blank.output().includes(grant))
})

test('/api/me waits at most 5 seconds for a check and then answers from what it has', async t => {
  const tidal = await startFakeTidal()
  t.after(() => tidal.close())
  const first = await startBlank({}, { tidal })
  let blank = first
  t.after(() => blank.stop())
  const user = tidal.addAccount({ displayName: 'Sam' })
  const cookie = await signInAs(first, tidal, user.id)
  // A "Tidal" that takes every connection and never answers.
  const hang = http.createServer(() => {})
  await new Promise(resolve => hang.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    hang.closeAllConnections()
    hang.close()
  })
  await first.stop({ keep: true })
  blank = await startBlank({ TIDAL_URL: `http://127.0.0.1:${hang.address().port}` }, { tidal, dir: first.dir })
  await ageChecks(blank)
  const began = Date.now()
  const me = await api(blank, cookie, 'GET', '/me')
  const took = Date.now() - began
  assert.equal(me.json.account.id, user.id)
  // At least the 5 seconds, and well short of the 10 seconds after which the check itself gives up: /api/me did not wait for it.
  assert.ok(took >= 4_500, `answered after ${took} ms`)
  assert.ok(took < 9_500, `waited ${took} ms, as long as the check`)
})

test('an upload that finishes after its sample account has run out leaves no file behind', async t => {
  const { blank } = await started(t, { BLANK_PREVIEW: '1' })
  const cookie = await sampleSignIn(blank)
  const db = await blank.db()
  const body = Buffer.from('%PDF-1.4 a slow upload')
  const reply = new Promise((resolve, reject) => {
    const req = http.request(`${blank.base}/api/uploads?kind=pdf`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/pdf', 'Content-Length': body.length },
    }, res => {
      let text = ''
      res.on('data', d => (text += d))
      res.on('end', () => resolve({ status: res.statusCode, text }))
    })
    req.on('error', reject)
    req.write(body.subarray(0, 5))
    // The rest is sent once the server has begun writing the file and the account has run out.
    ;(async () => {
      for (let i = 0; i < 50 && fs.readdirSync(blank.filesDir).length === 0; i++) await sleep(20)
      db.prepare('update accounts set created = ? where sample = 1').run(Date.now() - DAY)
      req.end(body.subarray(5))
    })()
  })
  const { status } = await reply
  assert.equal(status, 401)
  assert.deepEqual(fs.readdirSync(blank.filesDir), [])
})
