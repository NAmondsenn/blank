// Subjects, exams and the timer from Tidal. First units on a real database, with the fake Tidal and a clock the test
// moves: the account's copy of its subjects and exams, and Tidal's timer for each sitting. Then the routes, on the real
// server as a child process: the pages read Tidal's subjects, and a sitting starts, keeps and stops Tidal's timer.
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
const { subjectsOf, examsOf, accountTopics } = await import('../server/sky-data.mjs')
const { subjectSlot } = await import('../server/sky.mjs')
const { splitSubjectName, openStudySync, openSittingTimer, STUDY_EVERY_MS, ACTIVITY_EVERY_MS } = await import('../server/tidal-sync.mjs')
const { sweepIdleSittings, keepActivity } = await import('../server/sittings.mjs')

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const T0 = 1_800_000_000_000
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const sha = text => crypto.createHash('sha256').update(text).digest('base64url')

// What the code under test logs, collected for each test instead of printed, so a test can look at it.
function logs(t) {
  const lines = []
  const { log, warn, error } = console
  console.log = (...args) => lines.push(args.join(' '))
  console.warn = (...args) => lines.push(args.join(' '))
  console.error = (...args) => lines.push(args.join(' '))
  t.after(() => Object.assign(console, { log, warn, error }))
  return lines
}

/** The fake Tidal, a client for it, a fresh database, the accounts, and the study copy and the timer on a clock the test moves. */
async function unit(t, { wrap = client => client, shortTimeoutMs = 2_000 } = {}) {
  const lines = logs(t)
  const tidal = await startFakeTidal()
  t.after(() => tidal.close())
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blank-tidal-sync-'))
  const db = openDb(dataDir)
  t.after(() => {
    db.raw.close()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })
  const client = wrap(tidalClient({ url: tidal.url, appKey: APP_KEY, shortTimeoutMs }))
  const clock = { at: T0 }
  const now = () => clock.at
  const accounts = openAccounts(db, { adminId: ADMIN_ID, client, filesDir: path.join(dataDir, 'files'), now })
  const study = openStudySync({ db, accounts, client, now })
  const timer = openSittingTimer({ db, accounts, client, now })
  /** Signs `tidalId` in the way the callback does; returns the account's number here. */
  async function signIn(tidalId) {
    const verifier = crypto.randomBytes(32).toString('base64url')
    const reply = await client.token(tidal.issueCode(tidalId, sha(verifier)), verifier)
    assert.equal(reply.status, 200)
    accounts.signedIn({ account: reply.body.account, grant: reply.body.grant })
    return db.get('select id from accounts where tidal_id = ?', tidalId).id
  }
  const row = tidalId => db.get('select * from subjects where tidal_id = ?', tidalId)
  const studyCalls = () => tidal.calls('/internal/study/blank')
  return { tidal, client, db, clock, accounts, study, timer, signIn, row, studyCalls, lines }
}

/** A topic (a star) in the subject, as the page would make one. */
function addTopic(db, accountId, subjectId, name = 'Bellman-Ford') {
  return Number(db.run(`insert into topics (account_id, subject_id, source_kind, name, selection, points, created, updated, sky_x, sky_y)
    values (?, ?, 'keyfacts', ?, 'null', '[{"id":"a","text":"x","heading":"","kind":"text"}]', 1, 1, 300, 300)`, accountId, subjectId, name).lastInsertRowid)
}

/* ---------- Subject names ---------- */

test('a subject name that starts with a module code is split into the code and the rest; any other is all code', () => {
  const cases = [
    ['CSC2032 Algorithm Design and Analysis', 'CSC2032', 'Algorithm Design and Analysis'],
    ['CSC2031: Security Programming', 'CSC2031', 'Security Programming'],
    ['MAS2901 - Statistics', 'MAS2901', 'Statistics'],
    ['PHY1023A Waves, optics', 'PHY1023A', 'Waves, optics'],
    ['CSC2035', 'CSC2035', ''],
    ['CSC2035:', 'CSC2035', ''],
    ['  CSC2032   Algorithms  ', 'CSC2032', 'Algorithms'],
    ['Further maths', 'Further maths', ''],
    ['csc2032 algorithms', 'csc2032 algorithms', ''],
    ['CSC2032Algorithms', 'CSC2032Algorithms', ''],
    ['C2032 Algorithms', 'C2032 Algorithms', ''],
    ['CSC203456 Algorithms', 'CSC203456 Algorithms', ''],
  ]
  for (const [whole, code, name] of cases) assert.deepEqual(splitSubjectName(whole), { code, name }, whole)
})

/* ---------- The copy of subjects and exams ---------- */

test("an account's subjects and exams are read from Tidal: names split, slots in Tidal's order, times as Tidal keeps them", async t => {
  const { tidal, db, study, signIn, row, studyCalls } = await unit(t)
  const user = tidal.addAccount()
  const algo = tidal.addSubject(user.id, { name: 'CSC2032 Algorithm Design and Analysis', color: '#45E6CF' })
  const sec = tidal.addSubject(user.id, { name: 'CSC2031: Security Programming', color: '#56e896' })
  const maths = tidal.addSubject(user.id, { name: 'Further maths', color: '#b592ff' })
  const at = T0 + 30 * DAY + 90 * MINUTE
  tidal.addExam(user.id, { name: 'CSC2032 written exam', subjectId: algo.id, at, location: 'Hall A', notes: 'Closed book.', durationMin: 120 })
  tidal.addExam(user.id, { kind: 'coursework', name: 'Secure web app', subjectId: sec.id, at: at - 10 * DAY, notes: 'Hand in online.' })
  const id = await signIn(user.id)
  assert.equal(studyCalls(), 0, 'signing in reads nothing yet')
  await study.refresh(id)
  assert.equal(studyCalls(), 1)

  const expect = [[algo, 'CSC2032', 'Algorithm Design and Analysis', '#45e6cf', 0], [sec, 'CSC2031', 'Security Programming', '#56e896', 1],
    [maths, 'Further maths', '', '#b592ff', 2]]
  for (const [subject, code, name, colour, slot] of expect) {
    const stored = row(subject.id)
    assert.deepEqual([stored.account_id, stored.code, stored.name, stored.colour, stored.slot, stored.gone], [id, code, name, colour, slot, 0], code)
  }
  const subjects = subjectsOf(db, id, T0)
  assert.deepEqual(subjects.map(s => s.code), ['CSC2031', 'CSC2032', 'Further maths'])
  const algoHere = subjects.find(s => s.code === 'CSC2032')
  assert.deepEqual(algoHere.sky, subjectSlot(0))
  assert.deepEqual([algoHere.examDate, algoHere.examAt], [new Date(at).toLocaleDateString('en-CA'), at])
  const secHere = subjects.find(s => s.code === 'CSC2031')
  assert.deepEqual([secHere.examDate, secHere.examAt], [null, null], 'coursework is not an exam')

  const exams = examsOf(db, id)
  assert.equal(exams.length, 2)
  const exam = exams.find(e => e.kind === 'exam')
  assert.deepEqual([exam.subjectId, exam.name, exam.at, exam.location, exam.notes, exam.durationMin],
    [algoHere.id, 'CSC2032 written exam', at, 'Hall A', 'Closed book.', 120])
  const coursework = exams.find(e => e.kind === 'coursework')
  assert.deepEqual([coursework.subjectId, coursework.at, coursework.location, coursework.durationMin],
    [subjects.find(s => s.code === 'CSC2031').id, at - 10 * DAY, '', null])
})

test('a renamed or recoloured subject changes in place; one deleted in Tidal is gone and keeps its stars; new ones take the lowest free slots', async t => {
  const { tidal, db, clock, study, signIn, row } = await unit(t)
  const user = tidal.addAccount()
  const id = await signIn(user.id)
  // A subject Blank kept from before, in slot 4, that Tidal no longer lists.
  db.run(`insert into subjects (account_id, tidal_id, code, name, colour, slot, sky_cx, sky_cy, sky_r) values (?, 'old', 'OLD1001', '', '#ffffff', 4, 1, 1, 1)`, id)
  const [a, b, c] = ['CSC2032 Algorithms', 'CSC2031 Security', 'CSC2035 Systems'].map(name => tidal.addSubject(user.id, { name, color: '#111111' }))
  await study.refresh(id)
  assert.deepEqual([a, b, c].map(s => row(s.id).slot), [0, 1, 2])
  assert.equal(row('old').gone, 1, 'not in Tidal any more')
  const aId = row(a.id).id
  const star = addTopic(db, id, row(b.id).id)

  Object.assign(tidal.studyOf(user.id).subjects.find(s => s.id === a.id), { name: 'CSC2042 Advanced algorithms', color: '#ABCDEF' })
  tidal.deleteSubject(user.id, b.id)
  const d = tidal.addSubject(user.id, { name: 'Philosophy', color: '#222222' })
  const e = tidal.addSubject(user.id, { name: 'History', color: '#333333' })
  clock.at += STUDY_EVERY_MS
  await study.refresh(id)

  const renamed = row(a.id)
  assert.deepEqual([renamed.id, renamed.code, renamed.name, renamed.colour, renamed.slot, renamed.gone], [aId, 'CSC2042', 'Advanced algorithms', '#abcdef', 0, 0])
  const gone = row(b.id)
  assert.deepEqual([gone.code, gone.slot, gone.gone], ['CSC2031', 1, 1], 'gone with a star: it keeps its slot')
  assert.ok(accountTopics(db, id, clock.at).some(topic => topic.id === star), 'its star stays')
  assert.equal(subjectsOf(db, id, clock.at).find(s => s.id === gone.id).gone, true)
  assert.equal(row(c.id).gone, 0)
  // Gone with no stars: it gives its slot back and leaves the sky, so new subjects fill the lowest free slots.
  assert.equal(row('old').slot, null)
  assert.ok(!subjectsOf(db, id, clock.at).some(s => s.code === 'OLD1001'))
  assert.deepEqual([row(d.id).slot, row(e.id).slot], [3, 4])
  assert.equal(db.get('select count(*) as n from subjects where account_id = ?', id).n, 6)

  // When a gone subject's last star goes, so does its slot, and the next new subject takes it.
  db.run('delete from topics where id = ?', star)
  const f = tidal.addSubject(user.id, { name: 'Music', color: '#444444' })
  clock.at += STUDY_EVERY_MS
  await study.refresh(id)
  assert.equal(row(b.id).slot, null)
  assert.equal(row(f.id).slot, 1)
})

test("Tidal's subjects and exams are checked like browser input: bad rows are dropped with a log line and the rest are kept", async t => {
  const { tidal, db, clock, study, signIn, row, lines } = await unit(t)
  const user = tidal.addAccount()
  const id = await signIn(user.id)
  const good = { location: '', notes: '', durationMin: null }
  let subjects = [
    { id: 's1', name: 'CSC2032 Algorithms', color: '#45e6cf' },
    { id: 's2', name: 'Maths', color: '#56e896' },
  ]
  let exams = []
  tidal.study = () => ({ subjects, exams })
  await study.refresh(id)
  assert.equal(row('s2').colour, '#56e896')

  subjects = [
    { id: 's1', name: 'CSC2032 Algorithms', color: '#45e6cf' },
    { id: 's2', name: 'Maths', color: 'red' }, // known, but its row is bad now: left as it was, not gone
    { id: 's3', name: 'x'.repeat(201), color: '#45e6cf' },
    { id: 's4', name: '   ', color: '#45e6cf' },
    { id: 's5', name: 42, color: '#45e6cf' },
    { id: 's6', name: 'Physics', color: '#12345' },
    { id: 's7', name: 'Chemistry', color: '#1234567' },
    { id: 'no good!', name: 'Biology', color: '#45e6cf' },
    { id: 7, name: 'Geography', color: '#45e6cf' },
    { id: 's1', name: 'A second s1', color: '#000000' },
    null,
    'CSC2033',
    { id: 's8', name: 'y'.repeat(200), color: '#ABCDEF' },
  ]
  exams = [
    { id: 'e1', kind: 'exam', name: 'Final', subjectId: 's1', at: T0 + 30 * DAY, ...good, durationMin: 90 },
    { id: 'e2', kind: 'quiz', name: 'Quiz', subjectId: 's1', at: T0 + DAY, ...good },
    { id: 'e3', kind: 'exam', name: 'Written as text', subjectId: null, at: '2027-01-14T09:00:00Z', ...good },
    { id: 'e4', kind: 'exam', name: 'In seconds', subjectId: null, at: 1_800_000_000, ...good },
    { id: 'e5', kind: 'exam', name: 'Negative', subjectId: null, at: -1, ...good },
    { id: 'e6', kind: 'exam', name: 'z'.repeat(201), subjectId: null, at: T0 + DAY, ...good },
    { id: 'e7', kind: 'exam', name: 'Too long', subjectId: null, at: T0 + DAY, ...good, durationMin: 1441 },
    { id: 'e8', kind: 'exam', name: 'Half a minute', subjectId: null, at: T0 + DAY, ...good, durationMin: 1.5 },
    { id: 'e9', kind: 'exam', name: 'Where', subjectId: null, at: T0 + DAY, ...good, location: 'w'.repeat(201) },
    { id: 'e10', kind: 'exam', name: 'Notes', subjectId: null, at: T0 + DAY, ...good, notes: 'n'.repeat(2001) },
    { id: 'e1', kind: 'exam', name: 'A second e1', subjectId: null, at: T0 + DAY, ...good },
    { id: 'e11', kind: 'exam', name: '', subjectId: null, at: T0 + DAY, ...good },
    { id: 'e12', kind: 'exam', name: 'Far ahead', subjectId: null, at: Date.UTC(2200, 0, 1), ...good },
    7,
    { id: 'e13', kind: 'coursework', name: 'Essay', subjectId: 'unknown', at: T0 + 2 * DAY, ...good },
  ]
  clock.at += STUDY_EVERY_MS
  lines.length = 0
  await study.refresh(id)

  const stored = db.all('select tidal_id, gone from subjects where account_id = ? order by tidal_id', id)
  assert.deepEqual(stored.map(s => [s.tidal_id, s.gone]), [['s1', 0], ['s2', 0], ['s8', 0]])
  assert.equal(row('s2').colour, '#56e896', 'a bad row changes nothing')
  assert.equal(row('s8').colour, '#abcdef')
  assert.equal(row('s1').name, 'Algorithms', 'the first of two rows with one id')
  const kept = examsOf(db, id)
  assert.deepEqual(kept.map(e => e.name).sort(), ['Essay', 'Final'])
  assert.equal(kept.find(e => e.name === 'Final').subjectId, row('s1').id)
  assert.equal(kept.find(e => e.name === 'Essay').subjectId, null)

  assert.equal(lines.length, 1, lines.join('\n'))
  assert.match(lines[0], /dropped 11 subjects and 13 exams/i)
  for (const reason of ['name', 'colour', 'id', 'kind', 'time', 'length', 'duplicate']) assert.match(lines[0], new RegExp(reason), reason)
  for (const text of ['Physics', 'Biology', 'Quiz', 'Written as text', 'Negative', 's6', 'e2']) assert.ok(!lines[0].includes(text), `the log holds ${text}`)

  // The same bad rows next time: nothing new in the log while it lasts.
  clock.at += STUDY_EVERY_MS
  await study.refresh(id)
  assert.equal(lines.length, 1)
})

test('exams are replaced as a set, keep their numbers while Tidal keeps them, and an exam on no subject or one Blank does not know keeps null', async t => {
  const { tidal, db, clock, study, signIn, row } = await unit(t)
  const user = tidal.addAccount()
  const id = await signIn(user.id)
  const algo = tidal.addSubject(user.id, { name: 'CSC2032 Algorithms' })
  const old = tidal.addSubject(user.id, { name: 'CSC1001 Old' })
  const first = tidal.addExam(user.id, { name: 'Mock', subjectId: algo.id, at: T0 + DAY })
  const second = tidal.addExam(user.id, { name: 'Final', subjectId: algo.id, at: T0 + 30 * DAY })
  tidal.addExam(user.id, { name: 'Nobody', subjectId: null, at: T0 + 3 * DAY })
  tidal.addExam(user.id, { name: 'Old subject', subjectId: old.id, at: T0 + 4 * DAY })
  await study.refresh(id)
  const before = new Map(examsOf(db, id).map(e => [e.name, e]))
  assert.equal(before.size, 4)
  assert.equal(before.get('Final').subjectId, row(algo.id).id)
  assert.equal(before.get('Nobody').subjectId, null)
  assert.equal(before.get('Old subject').subjectId, row(old.id).id)

  // The mock is deleted in Tidal, the final moved, the old subject deleted (its exam stays in Tidal, on a subject Tidal no
  // longer lists), and a new exam added.
  const data = tidal.studyOf(user.id)
  data.exams.find(e => e.id === first.id).deletedAt = T0
  Object.assign(data.exams.find(e => e.id === second.id), { name: 'Final exam', at: T0 + 31 * DAY })
  tidal.deleteSubject(user.id, old.id)
  tidal.addExam(user.id, { name: 'Resit', subjectId: algo.id, at: T0 + 60 * DAY })
  clock.at += STUDY_EVERY_MS
  await study.refresh(id)

  const after = new Map(examsOf(db, id).map(e => [e.name, e]))
  assert.deepEqual([...after.keys()].sort(), ['Final exam', 'Nobody', 'Old subject', 'Resit'])
  assert.equal(after.get('Final exam').id, before.get('Final').id, 'the same exam keeps its number')
  assert.equal(after.get('Final exam').at, T0 + 31 * DAY)
  assert.equal(after.get('Old subject').subjectId, null, 'a subject Tidal no longer lists is no subject')
  assert.equal(after.get('Old subject').id, before.get('Old subject').id)
  assert.equal(db.get('select count(*) as n from exams where account_id = ?', id).n, 4)

  // Tidal with no exams at all: none are left.
  for (const exam of data.exams) exam.deletedAt = T0
  clock.at += STUDY_EVERY_MS
  await study.refresh(id)
  assert.equal(examsOf(db, id).length, 0)
})

test('Tidal is asked at most every 5 minutes, at once after a new sign-in, and reads asked for together are one call', async t => {
  const { tidal, clock, study, signIn, studyCalls } = await unit(t)
  const user = tidal.addAccount()
  tidal.addSubject(user.id, { name: 'CSC2032 Algorithms' })
  const id = await signIn(user.id)
  await Promise.all([study.refresh(id), study.refresh(id), study.refresh(id)])
  assert.equal(studyCalls(), 1)
  clock.at += STUDY_EVERY_MS - 1
  await study.refresh(id)
  assert.equal(studyCalls(), 1)
  clock.at += 1
  await study.refresh(id)
  assert.equal(studyCalls(), 2)
  // Signing in again gives a new grant: the next read goes to Tidal straight away.
  await signIn(user.id)
  await study.refresh(id)
  assert.equal(studyCalls(), 3)
  // A read that failed also counts, so a Tidal that is down is asked again in 5 minutes, not at every page.
  tidal.fail = 'network'
  clock.at += STUDY_EVERY_MS
  await study.refresh(id)
  await study.refresh(id)
  assert.equal(studyCalls(), 4)
  tidal.fail = null
  clock.at += STUDY_EVERY_MS
  await study.refresh(id)
  assert.equal(studyCalls(), 5)
})

test('a read that failed is tried again after 30 seconds while the account has no subjects from Tidal yet', async t => {
  const { tidal, clock, study, signIn, studyCalls } = await unit(t)
  const user = tidal.addAccount()
  tidal.addSubject(user.id, { name: 'CSC2032 Algorithms' })
  const id = await signIn(user.id)
  tidal.fail = 'network'
  await study.refresh(id)
  clock.at += 29_999
  await study.refresh(id)
  assert.equal(studyCalls(), 1)
  tidal.fail = null
  clock.at += 1
  await study.refresh(id)
  assert.equal(studyCalls(), 2, 'nothing was stored yet, so 30 seconds on it is asked again')
  // With its subjects stored, a read that fails waits the full 5 minutes.
  tidal.fail = 'network'
  clock.at += STUDY_EVERY_MS
  await study.refresh(id)
  clock.at += 30_000
  await study.refresh(id)
  assert.equal(studyCalls(), 3)
  clock.at += STUDY_EVERY_MS - 30_000
  await study.refresh(id)
  assert.equal(studyCalls(), 4)
})

test('Tidal down, slow, failing or answering nonsense: the stored copy stays as it was, and a lasting fault is one line', async t => {
  const { tidal, db, clock, study, signIn, lines } = await unit(t, { shortTimeoutMs: 300 })
  const user = tidal.addAccount()
  const id = await signIn(user.id)
  const algo = tidal.addSubject(user.id, { name: 'CSC2032 Algorithms', color: '#45e6cf' })
  tidal.addExam(user.id, { name: 'Final', subjectId: algo.id, at: T0 + DAY })
  await study.refresh(id)
  const snapshot = () => JSON.stringify([subjectsOf(db, id, T0), examsOf(db, id)])
  const kept = snapshot()
  const realStudy = tidal.study
  const faults = [
    () => { tidal.fail = 'network' },
    () => { tidal.fail = 500 },
    () => { tidal.fail = 502 },
    () => { tidal.delay = 1_000 },
    () => { tidal.study = () => ({ subjects: 'all of them', exams: [] }) },
    () => { tidal.study = () => ({ subjects: [] }) },
    () => { tidal.study = () => [] },
  ]
  for (const fault of faults) {
    fault()
    clock.at += STUDY_EVERY_MS
    const began = Date.now()
    await study.refresh(id)
    assert.ok(Date.now() - began < 900, 'a slow Tidal is not waited for past the timeout')
    assert.equal(snapshot(), kept, String(fault))
    Object.assign(tidal, { fail: null, delay: 0, study: realStudy })
  }
  assert.equal(new Set(lines).size, lines.length, 'no line twice in a row')
  assert.ok(lines.length >= 2 && lines.length <= faults.length, lines.join('\n'))
  // A waiting account and an unknown grant are not refusals either.
  tidal.accounts.get(user.id).status = 'pending'
  clock.at += STUDY_EVERY_MS
  await study.refresh(id)
  assert.equal(snapshot(), kept)
  assert.ok(db.get('select "grant" from accounts where id = ?', id).grant, 'still signed in')
})

test("only Tidal ending the grant signs the account out, and an answer about an older grant doesn't", async t => {
  let refuse = false
  let hold = null // the refusal is held back until this settles
  const { tidal, db, clock, study, signIn } = await unit(t, {
    wrap: client => ({
      ...client,
      study: async grant => {
        const reply = await client.study(grant)
        if (!refuse) return reply
        await hold
        return { status: 403, body: { error: 'grant_ended', reason: 'revoked' } }
      },
    }),
  })
  const user = tidal.addAccount()
  const id = await signIn(user.id)
  await study.refresh(id)
  // Tidal answers that the grant has ended only after the account has signed in again with a new one.
  refuse = true
  let release
  hold = new Promise(resolve => (release = resolve))
  clock.at += STUDY_EVERY_MS
  const reading = study.refresh(id)
  await signIn(user.id)
  release()
  await reading
  const after = db.get('select "grant", ended_reason from accounts where id = ?', id)
  assert.ok(after.grant, 'the new grant is untouched')
  assert.equal(after.ended_reason, null)
  assert.equal(db.get('select count(*) as n from sessions where account_id = ?', id).n, 2)
  // About the grant it holds, the refusal signs it out everywhere (a new grant makes the read due at once).
  await study.refresh(id)
  const ended = db.get('select "grant", ended_reason from accounts where id = ?', id)
  assert.deepEqual([ended.grant, ended.ended_reason], [null, 'revoked'])
  assert.equal(db.get('select count(*) as n from sessions where account_id = ?', id).n, 0)
})

test('sample accounts, accounts with no grant and accounts that have ended are never read; an answer after the account ended writes nothing', async t => {
  const { tidal, db, clock, accounts, study, signIn, studyCalls, lines } = await unit(t)
  const sample = Number(db.run(`insert into accounts (sample, username, display_name, status, created) values (1, 'sample', 'Sample', 'approved', ?)`, T0).lastInsertRowid)
  await study.refresh(sample)
  await study.refresh(999)
  const user = tidal.addAccount()
  tidal.addSubject(user.id, { name: 'CSC2032 Algorithms' })
  const id = await signIn(user.id)
  accounts.endAccount(id, 'revoked')
  await study.refresh(id)
  assert.equal(studyCalls(), 0)

  // The account ends while Tidal is answering: its row is still there, and the answer must not be written into it.
  const other = tidal.addAccount()
  tidal.addSubject(other.id, { name: 'CSC2031 Security' })
  const otherId = await signIn(other.id)
  tidal.delay = 150
  clock.at += STUDY_EVERY_MS
  const reading = study.refresh(otherId)
  await sleep(50)
  accounts.endAccount(otherId, 'revoked')
  await reading
  assert.equal(db.get('select count(*) as n from subjects where account_id = ?', otherId).n, 0)
  assert.ok(!lines.some(line => /could not be saved/.test(line)), lines.join('\n'))
})

/* ---------- Tidal's timer for a sitting (units) ---------- */

/** A signed-in account with one subject read from Tidal and one topic in it; open() makes a sitting on that topic. */
async function sitting(t, options) {
  const rig = await unit(t, options)
  const user = rig.tidal.addAccount()
  const subject = rig.tidal.addSubject(user.id, { name: 'CSC2032 Algorithms' })
  const id = await rig.signIn(user.id)
  await rig.study.refresh(id)
  const topic = addTopic(rig.db, id, rig.row(subject.id).id)
  const open = () => Number(rig.db.run('insert into sittings (account_id, topic_id, started) values (?, ?, ?)', id, topic, rig.clock.at).lastInsertRowid)
  const finish = sittingId => rig.db.run('update sittings set ended = ? where id = ?', rig.clock.at, sittingId)
  // What Blank asked Tidal's timer to do, leaving out the activity it passed on.
  const actions = () => rig.tidal.timerActions().filter(body => body.action !== 'activity').map(body => body.action)
  const activity = () => rig.tidal.timerActions().filter(body => body.action === 'activity').length
  return { ...rig, user, subject, id, topic, open, finish, actions, activity }
}

test('a sitting answers at once and settles with Tidal behind it; activity is passed on at most once a minute', async t => {
  const { tidal, clock, timer, id, open, activity } = await sitting(t)
  const first = open()
  assert.equal(timer.start(first, id), 'pending')
  // The first activity waits for the start to settle, and carries what Tidal said.
  assert.equal(await timer.activity(first, id), 'counting')
  assert.equal(activity(), 0, 'asking Tidal at the start was this minute\'s call')
  assert.deepEqual(tidal.timerActions().map(body => body.action), ['start'])
  const started = clock.at
  for (const [after, want] of [[30_000, 0], [ACTIVITY_EVERY_MS, 1], [ACTIVITY_EVERY_MS + 30_000, 1], [2 * ACTIVITY_EVERY_MS, 2], [2 * ACTIVITY_EVERY_MS, 2]]) {
    clock.at = started + after
    assert.equal(await timer.activity(first, id), 'counting')
    assert.equal(activity(), want, `after ${after} ms`)
  }
})

test('a failed ping keeps what Tidal said last, and the sitting still finishes as counted', async t => {
  const { tidal, clock, timer, id, open, finish, actions } = await sitting(t)
  const s = open()
  timer.start(s, id)
  assert.equal(await timer.activity(s, id), 'counting')
  for (const fault of ['network', 500]) {
    tidal.fail = fault
    clock.at += ACTIVITY_EVERY_MS
    assert.equal(await timer.activity(s, id), 'counting', String(fault))
  }
  tidal.fail = null
  finish(s)
  assert.equal(await timer.end(s, id, true), 'counted')
  assert.deepEqual(actions(), ['start', 'stop'])
})

test("Tidal's replies say where the timer is: moved on, the sitting is off and the timer not Blank's to stop; back on the subject, counting again", async t => {
  const { tidal, user, subject, clock, timer, id, open, finish, actions } = await sitting(t)
  const other = tidal.addSubject(user.id, { name: 'CSC2031 Security' })
  const s = open()
  timer.start(s, id)
  assert.equal(await timer.activity(s, id), 'counting')
  tidal.startTimer(user.id, other.id, { source: 'notes' })
  clock.at += ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(s, id), 'off')
  // Started again on the subject, from Tidal itself: counting again, but that timer is Tidal's, not this sitting's.
  tidal.startTimer(user.id, subject.id)
  clock.at += ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(s, id), 'counting')
  finish(s)
  assert.equal(await timer.end(s, id, true), 'counted')
  assert.deepEqual(actions(), ['start'])
  assert.equal(tidal.studyOf(user.id).timer.active, true)
})

test('a timer paused by hand in Tidal is not counting, and is again once it runs; an idle pause the ping wakes still counts', async t => {
  const { tidal, user, clock, timer, id, open, finish, actions } = await sitting(t)
  // Tidal's own page acting on the timer, as the person would there (not a call from Blank).
  const inTidal = action => tidal.timer(user.id, 'blank', { action })
  const s = open()
  timer.start(s, id)
  assert.equal(await timer.activity(s, id), 'counting')
  // Paused by hand: the activity Blank passes on does not wake it, so its reply shows it paused.
  inTidal('pause')
  clock.at += ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(s, id), 'off')
  inTidal('resume')
  clock.at += ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(s, id), 'counting', 'running again')
  // Paused by Tidal for being idle: the activity itself wakes it, and that same reply shows it running.
  Object.assign(tidal.studyOf(user.id).timer, { paused: true, idle: true, runningSince: null })
  clock.at += ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(s, id), 'counting')
  assert.equal(tidal.studyOf(user.id).timer.paused, false)
  // Paused by hand at the finish: it says off, and the paused timer is still Blank's own, so its sitting stops it.
  inTidal('pause')
  clock.at += ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(s, id), 'off')
  finish(s)
  assert.equal(await timer.end(s, id, true), 'off')
  assert.deepEqual(actions(), ['start', 'stop'])
  assert.equal(tidal.studyOf(user.id).timer.active, false)
})

test('a start Tidal did not answer stays pending, and is tried again with the activity a minute on', async t => {
  const { tidal, clock, timer, id, open, finish, actions } = await sitting(t)
  const s = open()
  tidal.fail = 'network'
  assert.equal(timer.start(s, id), 'pending')
  assert.equal(await timer.activity(s, id), 'pending', 'no answer from Tidal yet')
  tidal.fail = null
  clock.at += 30_000
  assert.equal(await timer.activity(s, id), 'pending', 'not asked again within the minute')
  assert.deepEqual(actions(), [])
  clock.at += 30_000
  assert.equal(await timer.activity(s, id), 'counting')
  assert.deepEqual(actions(), ['start'])
  finish(s)
  assert.equal(await timer.end(s, id, true), 'counted')
  assert.deepEqual(actions(), ['start', 'stop'], 'this sitting started it, so it stops it')
  // Never answered at all: the finish says off.
  const never = open()
  tidal.fail = 500
  timer.start(never, id)
  finish(never)
  assert.equal(await timer.end(never, id, true), 'off')
  assert.equal(await timer.activity(never, id), 'off', 'its settle, still out, finds it finished')
})

test('Done while the start is still settling: nothing is started after it, a start already out is stopped, and the finish waits for neither', async t => {
  const { tidal, user, db, timer, id, open, finish, actions } = await sitting(t)
  // As the route does: the end is saved first, then the finish answers; the stop behind it is over before the next step.
  const done = async s => {
    finish(s)
    const began = Date.now()
    const { word, stopped } = timer.finish(s, id, true)
    const ms = Date.now() - began
    await stopped
    return { word, ms }
  }
  const running = () => tidal.studyOf(user.id).timer.active
  const until = async seen => { for (let i = 0; i < 300 && !seen(); i++) await sleep(10) }
  tidal.delay = 300

  // Done while Tidal is still saying where the timer is: nothing is started after it.
  const a = open()
  assert.equal(timer.start(a, id), 'pending')
  const endA = await done(a)
  assert.equal(endA.word, 'off')
  assert.ok(endA.ms < 250, `the finish waited ${endA.ms} ms`)
  assert.equal(await timer.activity(a, id), 'off', 'waits for the settle still out, which finds the sitting finished')
  assert.deepEqual(actions(), [])
  assert.equal(running(), false)

  // Done while the start call is out: it lands after the finish, and the sitting stops what it started.
  const b = open()
  timer.start(b, id)
  await until(() => tidal.timerActions().some(body => body.action === 'start'))
  const endB = await done(b)
  assert.equal(endB.word, 'off')
  assert.ok(endB.ms < 250, `the finish waited ${endB.ms} ms`)
  await timer.activity(b, id)
  assert.deepEqual(actions(), ['start', 'stop'])
  assert.equal(running(), false)
  assert.equal(db.get('select tidal_started from sittings where id = ?', b).tidal_started, 0)

  // Done just after the start answered: the sitting owns the timer, and the finish's one call stops it.
  const c = open()
  timer.start(c, id)
  assert.equal(await timer.activity(c, id), 'counting')
  const endC = await done(c)
  assert.equal(endC.word, 'counted')
  assert.ok(endC.ms < 250, `the finish waited ${endC.ms} ms`)
  assert.deepEqual(actions(), ['start', 'stop', 'start', 'stop'])
  assert.equal(running(), false)
})

test('two sittings starting at once both send a start, and only one of them owns the timer', async t => {
  const { tidal, user, db, clock, timer, id, open, finish, actions } = await sitting(t)
  tidal.delay = 100
  const pc = open()
  const phone = open()
  timer.start(pc, id)
  timer.start(phone, id)
  await Promise.all([timer.activity(pc, id), timer.activity(phone, id)])
  tidal.delay = 0
  assert.deepEqual(actions(), ['start', 'start'], 'both read no timer before either start landed')
  const owns = s => db.get('select tidal_started from sittings where id = ?', s).tidal_started
  assert.equal(owns(pc) + owns(phone), 1)
  const [owner, other] = owns(pc) ? [pc, phone] : [phone, pc]
  // Someone is at the owner after the other began (the route keeps that as its last activity).
  db.run('update sittings set active_at = ? where id = ?', clock.at + 1, owner)
  finish(other)
  assert.equal(await timer.end(other, id, true), 'counted')
  assert.equal(tidal.studyOf(user.id).timer.active, true, "the other one's Done leaves it running while the owner is in use")
  finish(owner)
  assert.equal(await timer.end(owner, id, true), 'counted')
  assert.deepEqual(actions(), ['start', 'start', 'stop'])
  assert.equal(tidal.studyOf(user.id).timer.active, false)
})

test("the owner's Done hands the timer to another sitting on the subject in use since someone was last at the owner, and that one's Done stops it", async t => {
  const { tidal, user, db, clock, timer, id, open, finish, actions } = await sitting(t)
  const owns = s => db.get('select tidal_started from sittings where id = ?', s).tidal_started
  // Someone at the sitting at `when`, kept as its last activity, as the routes keep it.
  const at = (s, when) => db.run('update sittings set active_at = ? where id = ?', when, s)
  const running = () => tidal.studyOf(user.id).timer.active
  /** The PC starts the timer, and the phone, on the same subject, carries it on. */
  const both = async () => {
    const pc = open()
    timer.start(pc, id)
    assert.equal(await timer.activity(pc, id), 'counting')
    const phone = open()
    timer.start(phone, id)
    assert.equal(await timer.activity(phone, id), 'counting')
    assert.deepEqual([owns(pc), owns(phone)], [1, 0])
    return { pc, phone }
  }

  // The phone was last used after the PC: the PC's Done hands it the timer and sends nothing, so its time still counts.
  const one = await both()
  at(one.pc, clock.at + 1_000)
  at(one.phone, clock.at + 2_000)
  finish(one.pc)
  assert.equal(await timer.end(one.pc, id, true), 'counted')
  assert.equal(running(), true, "the phone's time still counts")
  assert.deepEqual([owns(one.pc), owns(one.phone)], [0, 1])
  assert.deepEqual(actions(), ['start'])
  finish(one.phone)
  assert.equal(await timer.end(one.phone, id, true), 'counted')
  assert.equal(running(), false, "the phone's Done stopped it")
  assert.deepEqual(actions(), ['start', 'stop'])

  // Pages are heard from at most once a minute, so a phone last heard from a minute before the PC was in use with it
  // (heard from a moment after the PC began, as a phone opened beside it is).
  clock.at += 60 * MINUTE
  const two = await both()
  at(two.pc, clock.at + MINUTE)
  at(two.phone, clock.at + 1_000)
  finish(two.pc)
  assert.equal(await timer.end(two.pc, id, true), 'counted')
  assert.deepEqual([running(), owns(two.phone)], [true, 1])
  finish(two.phone)
  assert.equal(await timer.end(two.phone, id, true), 'counted')
  assert.equal(running(), false)

  // A phone left ten minutes before someone was last at the PC is not in use: the PC's Done stops the timer.
  clock.at += 60 * MINUTE
  const three = await both()
  at(three.pc, clock.at + 10 * MINUTE)
  at(three.phone, clock.at)
  finish(three.pc)
  assert.equal(await timer.end(three.pc, id, true), 'counted')
  assert.deepEqual([running(), owns(three.phone)], [false, 0])
  assert.deepEqual(actions(), ['start', 'stop', 'start', 'stop', 'start', 'stop'])
})

test("a sitting asleep while another resumes the timer it started no longer owns it, and its Done leaves it to the other", async t => {
  const { tidal, user, db, clock, timer, id, open, finish, actions } = await sitting(t)
  const owns = s => db.get('select tidal_started from sittings where id = ?', s).tidal_started
  const pc = open()
  timer.start(pc, id)
  assert.equal(await timer.activity(pc, id), 'counting')
  // The PC sleeps and Tidal pauses the timer for being idle; the phone's start resumes it, so the phone owns it now.
  Object.assign(tidal.studyOf(user.id).timer, { paused: true, idle: true, runningSince: null })
  clock.at += 20 * MINUTE
  const phone = open()
  timer.start(phone, id)
  assert.equal(await timer.activity(phone, id), 'counting')
  assert.deepEqual([owns(pc), owns(phone)], [0, 1])
  // The PC wakes to the timer running, which counts for it but is not its own any more.
  clock.at += ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(pc, id), 'counting')
  assert.equal(owns(pc), 0)
  finish(pc)
  assert.equal(await timer.end(pc, id, true), 'counted')
  assert.equal(tidal.studyOf(user.id).timer.active, true)
  finish(phone)
  assert.equal(await timer.end(phone, id, true), 'counted')
  assert.deepEqual(actions(), ['start', 'start', 'stop'])
  assert.equal(tidal.studyOf(user.id).timer.active, false)
})

test("a newer sitting's start takes the timer from an old one whose stop failed, so the old one's Done again sends nothing", async t => {
  const { tidal, user, subject, db, clock, study, row, timer, id, open, finish, actions } = await sitting(t)
  const owns = s => db.get('select tidal_started from sittings where id = ?', s).tidal_started
  const other = tidal.addSubject(user.id, { name: 'CSC2031 Security' })
  clock.at += STUDY_EVERY_MS
  await study.refresh(id)
  const otherTopic = addTopic(db, id, row(other.id).id, 'Hashing')
  const owed = () => db.all('select subject from owed_stops where account_id = ?', id).map(o => o.subject)
  // X's own timer, and X's Done, whose stop fails: the stop is owed on X's subject, for a Done again (or the sweep) to make.
  const x = open()
  timer.start(x, id)
  assert.equal(await timer.activity(x, id), 'counting')
  tidal.fail = 500
  finish(x)
  assert.equal(await timer.end(x, id, true), 'counted')
  tidal.fail = null
  assert.deepEqual(owed(), [subject.id])
  // Y starts on the other subject: Tidal ends X's timer as it starts Y's, which Y owns, so X's stop is owed no longer.
  const y = Number(db.run('insert into sittings (account_id, topic_id, started) values (?, ?, ?)', id, otherTopic, clock.at).lastInsertRowid)
  timer.start(y, id)
  assert.equal(await timer.activity(y, id), 'counting')
  assert.deepEqual([owns(x), owns(y)], [0, 1])
  assert.deepEqual(owed(), [])
  const sent = actions().length
  assert.equal(await timer.end(x, id, false), 'counted')
  assert.equal(actions().length, sent, "X's Done again sends nothing")
  assert.equal(tidal.studyOf(user.id).timer.active, true, "Y's timer runs on")
  finish(y)
  assert.equal(await timer.end(y, id, true), 'counted')
  assert.equal(tidal.studyOf(user.id).timer.active, false)
})

test('a stop that fails after a newer start has taken the timer leaves no stop owed', async t => {
  // A read of Tidal's timer can be held back, and then fail as if Tidal could not be reached, until the test lets it go.
  let hold = null
  const { tidal, user, db, clock, study, row, timer, id, open, finish } = await sitting(t, {
    wrap: client => ({
      ...client,
      timer: async grant => {
        if (!hold || hold.reached) return client.timer(grant)
        hold.reached = true
        await hold.promise
        throw new TypeError('fetch failed')
      },
    }),
  })
  const owns = s => db.get('select tidal_started from sittings where id = ?', s).tidal_started
  const owed = () => db.all('select subject from owed_stops where account_id = ?', id).map(o => o.subject)
  const other = tidal.addSubject(user.id, { name: 'CSC2031 Security' })
  clock.at += STUDY_EVERY_MS
  await study.refresh(id)
  const otherTopic = addTopic(db, id, row(other.id).id, 'Hashing')
  const x = open()
  timer.start(x, id)
  assert.equal(await timer.activity(x, id), 'counting')
  // Y starts on the other subject, past waiting for the account's stops before X's Done sends X's stop, whose read is held.
  const y = Number(db.run('insert into sittings (account_id, topic_id, started) values (?, ?, ?)', id, otherTopic, clock.at).lastInsertRowid)
  timer.start(y, id)
  hold = { reached: false }
  hold.promise = new Promise(resolve => (hold.release = resolve))
  finish(x)
  const ending = timer.end(x, id, true)
  assert.ok(hold.reached, "X's stop is reading the timer")
  // Y's start takes the timer: Tidal ends X's as it starts Y's.
  assert.equal(await timer.activity(y, id), 'counting')
  assert.deepEqual([owns(x), owns(y)], [0, 1])
  // X's read fails only now, when the timer is no longer X's: there is nothing of X's to owe.
  hold.release()
  assert.equal(await ending, 'counted')
  assert.deepEqual(owed(), [], 'no stop owed on X\'s subject')
  assert.deepEqual([tidal.studyOf(user.id).timer.active, tidal.studyOf(user.id).timer.subjectId], [true, other.id], "Y's timer runs on")
})

test('a sitting deleted with its star while its start is out takes the timer from no one', async t => {
  // Tidal's answer to a start can be held back until the test lets it go.
  let hold = null
  const { tidal, user, subject, db, row, timer, id, open, finish, actions } = await sitting(t, {
    wrap: client => ({
      ...client,
      timerAction: async (grant, body) => {
        const reply = await client.timerAction(grant, body)
        if (body.action === 'start' && hold) {
          hold.reached = true
          await hold.promise
        }
        return reply
      },
    }),
  })
  const owns = s => db.get('select tidal_started from sittings where id = ?', s).tidal_started
  // P owns the timer, which Tidal has paused for being idle.
  const p = open()
  timer.start(p, id)
  assert.equal(await timer.activity(p, id), 'counting')
  Object.assign(tidal.studyOf(user.id).timer, { paused: true, idle: true, runningSince: null })
  // Q, on another star of the subject, starts: Tidal resumes P's timer, and Q's star is deleted before that answer lands.
  const prim = addTopic(db, id, row(subject.id).id, 'Prim')
  const q = Number(db.run('insert into sittings (account_id, topic_id, started) values (?, ?, ?)', id, prim, Date.now()).lastInsertRowid)
  hold = { reached: false }
  hold.promise = new Promise(resolve => (hold.release = resolve))
  timer.start(q, id)
  for (let i = 0; i < 300 && !hold.reached; i++) await sleep(10)
  assert.ok(hold.reached, 'the start reached Tidal')
  db.run('delete from topics where id = ?', prim)
  hold.release()
  assert.equal(await timer.activity(q, id), 'off', 'its settle is over, and it is gone')
  assert.equal(owns(p), 1, 'P still owns the timer')
  finish(p)
  assert.equal(await timer.end(p, id, true), 'counted')
  assert.deepEqual(actions(), ['start', 'start', 'stop'])
  assert.equal(tidal.studyOf(user.id).timer.active, false, "P's Done stopped it")
})

test("a ping waiting on its sitting's start touches nothing of a new sitting given that number after its star was deleted", async t => {
  // Tidal's answer to a start can be held back until the test lets it go.
  let hold = null
  const { subject, db, clock, row, timer, id, topic } = await sitting(t, {
    wrap: client => ({
      ...client,
      timerAction: async (grant, body) => {
        const reply = await client.timerAction(grant, body)
        if (body.action === 'start' && hold) {
          hold.reached = true
          await hold.promise
        }
        return reply
      },
    }),
  })
  // S, on a star of its own, starts the timer; while Tidal's answer is out, its page pings, which waits for it.
  const prim = addTopic(db, id, row(subject.id).id, 'Prim')
  const s = Number(db.run('insert into sittings (account_id, topic_id, started) values (?, ?, ?)', id, prim, clock.at).lastInsertRowid)
  hold = { reached: false }
  hold.promise = new Promise(resolve => (hold.release = resolve))
  timer.start(s, id)
  for (let i = 0; i < 300 && !hold.reached; i++) await sleep(10)
  assert.ok(hold.reached, 'the start reached Tidal')
  const ping = timer.activity(s, id)
  // S's star is deleted, and S's number goes to N, a new sitting of the account on another star of the subject.
  db.run('delete from topics where id = ?', prim)
  clock.at += MINUTE
  const n = Number(db.run('insert into sittings (account_id, topic_id, started) values (?, ?, ?)', id, topic, clock.at).lastInsertRowid)
  assert.equal(n, s, 'the number is given again')
  // What a ping writes. (The timer S's start began is handed to N, which began since: the settle's doing, not the ping's.)
  const pinged = () => db.get('select tidal, tidal_activity_at from sittings where id = ?', n)
  const before = pinged()
  hold.release()
  assert.equal(await ping, 'off', 'S is gone')
  assert.deepEqual(pinged(), before, "N's Tidal ping clock and word are as they were")
})

/**
 * The sitting rig, and S: a sitting on a star of its own whose start reaches Tidal, which starts the timer. Tidal's answer
 * is held back: `deleteStar()` deletes S's star as the route deletes one, and then `land()` lets the answer through.
 */
async function goneWhileStarting(t) {
  let hold = null
  const rig = await sitting(t, {
    wrap: client => ({
      ...client,
      timerAction: async (grant, body) => {
        const reply = await client.timerAction(grant, body)
        if (body.action === 'start' && hold && !hold.reached) {
          hold.reached = true
          await hold.promise
        }
        return reply
      },
    }),
  })
  const { tidal, user, subject, db, row, clock, timer, id } = rig
  const prim = addTopic(db, id, row(subject.id).id, 'Prim')
  const s = Number(db.run('insert into sittings (account_id, topic_id, started) values (?, ?, ?)', id, prim, clock.at).lastInsertRowid)
  hold = { reached: false }
  hold.promise = new Promise(resolve => (hold.release = resolve))
  timer.start(s, id)
  for (let i = 0; i < 300 && !hold.reached; i++) await sleep(10)
  assert.ok(hold.reached, 'the start reached Tidal')
  assert.equal(tidal.studyOf(user.id).timer.active, true)
  /** The guarded stop first (S has no timer of its own yet), then the rows. */
  const deleteStar = async () => {
    await timer.beforeDelete(prim, id)
    db.run('delete from topics where id = ? and account_id = ?', prim, id)
    assert.equal(db.get('select count(*) as n from sittings where id = ?', s).n, 0, 'S went with its star')
  }
  /** Lets Tidal's answer to S's start through, and resolves once S's settle is over (S's number not given again yet). */
  const land = async () => {
    hold.release()
    assert.equal(await timer.activity(s, id), 'off', 'its settle is over, and it is gone')
  }
  const running = () => tidal.studyOf(user.id).timer.active
  const owed = () => db.all('select subject from owed_stops where account_id = ?', id).map(o => o.subject)
  const owns = x => db.get('select tidal_started from sittings where id = ?', x).tidal_started
  return { ...rig, s, deleteStar, land, running, owed, owns }
}

test("a start that lands after its sitting has gone with its star leaves no timer running: the stop is made at once", async t => {
  const { deleteStar, land, running, owed, actions } = await goneWhileStarting(t)
  await deleteStar()
  await land()
  assert.equal(running(), false, 'the timer its start began is stopped')
  assert.deepEqual(actions(), ['start', 'stop'])
  assert.deepEqual(owed(), [])
})

test("a start that lands after its sitting has gone while Tidal is down for the stop: the stop is owed, and the next sweep makes it", async t => {
  const { tidal, subject, db, clock, timer, deleteStar, land, running, owed, actions } = await goneWhileStarting(t)
  await deleteStar()
  tidal.fail = 'network'
  await land()
  tidal.fail = null
  assert.deepEqual(owed(), [subject.id], 'the stop is owed')
  assert.equal(running(), true, 'the stop did not reach Tidal')
  clock.at += 60 * MINUTE
  await sweepIdleSittings({ db, timer, now: clock.at })
  assert.equal(running(), false, 'the next sweep made it')
  assert.deepEqual(owed(), [])
  assert.deepEqual(actions(), ['start', 'stop'])
})

test('a start that lands after its sitting has gone hands the timer to a sitting on the subject begun since, and not to one left before', async t => {
  const { db, clock, timer, id, s, topic, open, finish, deleteStar, land, running, owns, actions } = await goneWhileStarting(t)
  // N begins after S's start, and carries on the timer it began; A, on the subject, was last at a minute before S began.
  const began = clock.at
  clock.at += 10_000
  const n = open()
  timer.start(n, id)
  assert.equal(await timer.activity(n, id), 'counting')
  assert.equal(owns(n), 0, 'carried on, not started')
  await deleteStar()
  const a = Number(db.run('insert into sittings (account_id, topic_id, started, active_at) values (?, ?, ?, ?)',
    id, topic, began - 2 * MINUTE, began - MINUTE).lastInsertRowid)
  assert.notEqual(a, s, "S's number is not given again yet")
  await land()
  assert.deepEqual([owns(a), owns(n)], [0, 1], 'N was handed the timer, and A was not')
  assert.equal(running(), true, "N's time still counts")
  assert.deepEqual(actions(), ['start'])
  finish(n)
  assert.equal(await timer.end(n, id, true), 'counted')
  assert.equal(running(), false, "N's Done stopped it")
  assert.deepEqual(actions(), ['start', 'stop'])
})

/**
 * The sitting rig, with a say over the next start Blank sends: `nextStart({ lose })` loses Tidal's answer on the way
 * back, as a timeout or a dropped connection does, once Tidal has made the start; `never` loses the start before it
 * reaches Tidal; `hold` holds the call until the test lets it go, and returns the hold.
 */
async function startsAsked(t) {
  let next = null
  const rig = await sitting(t, {
    wrap: client => ({
      ...client,
      timerAction: async (grant, body) => {
        if (body.action !== 'start' || !next) return client.timerAction(grant, body)
        const { lose, never, hold } = next
        next = null
        const reply = never ? null : await client.timerAction(grant, body)
        if (hold) {
          hold.reached = true
          await hold.promise
        }
        if (lose || never) throw new TypeError('fetch failed')
        return reply
      },
    }),
  })
  const { tidal, user, subject, db, row, clock, timer, id } = rig
  const nextStart = ({ lose = false, never = false, hold = false } = {}) => {
    const held = hold ? { reached: false } : null
    if (held) held.promise = new Promise(resolve => (held.release = resolve))
    next = { lose, never, hold: held }
    return held
  }
  const reached = async held => {
    for (let i = 0; i < 300 && !held.reached; i++) await sleep(10)
    assert.ok(held.reached, 'the start was sent')
  }
  /** A sitting on a star of its own, and the star's delete as the route makes it (the guarded stop first, then the rows). */
  const onOwnStar = () => {
    const star = addTopic(db, id, row(subject.id).id, 'Prim')
    const s = Number(db.run('insert into sittings (account_id, topic_id, started) values (?, ?, ?)', id, star, clock.at).lastInsertRowid)
    const deleteStar = async () => {
      await timer.beforeDelete(star, id)
      db.run('delete from topics where id = ? and account_id = ?', star, id)
    }
    return { s, deleteStar }
  }
  const running = () => tidal.studyOf(user.id).timer.active
  const owed = () => db.all('select subject from owed_stops where account_id = ?', id).map(o => o.subject)
  const owns = x => db.get('select tidal_started from sittings where id = ?', x).tidal_started
  return { ...rig, nextStart, reached, onOwnStar, running, owed, owns }
}

test("a start Tidal made but never answered: Done before the next ping stops the timer, and so does the sweep's finish of one left", async t => {
  const { db, clock, timer, id, open, finish, actions, nextStart, running, owed } = await startsAsked(t)
  const s = open()
  nextStart({ lose: true })
  timer.start(s, id)
  assert.equal(await timer.activity(s, id), 'pending', 'no answer yet')
  assert.equal(running(), true, 'Tidal made the start')
  finish(s)
  assert.equal(await timer.end(s, id, true), 'off')
  assert.equal(running(), false, 'Done stopped it')
  assert.deepEqual(actions(), ['start', 'stop'])
  // Left by Back before its next ping: the sweep's finish of it stops the timer.
  const left = open()
  nextStart({ lose: true })
  timer.start(left, id)
  assert.equal(await timer.activity(left, id), 'pending')
  assert.equal(running(), true)
  clock.at += 13 * 60 * MINUTE
  await sweepIdleSittings({ db, timer, now: clock.at })
  assert.notEqual(db.get('select ended from sittings where id = ?', left).ended, null, 'the sweep finished it')
  assert.equal(running(), false, "the sweep's finish stopped it")
  assert.deepEqual(actions(), ['start', 'stop', 'start', 'stop'])
  assert.deepEqual(owed(), [])
})

test('a start Tidal made but never answered, then its star deleted before the next ping: the delete stops the timer', async t => {
  const { timer, id, actions, nextStart, onOwnStar, running, owed } = await startsAsked(t)
  const { s, deleteStar } = onOwnStar()
  nextStart({ lose: true })
  timer.start(s, id)
  assert.equal(await timer.activity(s, id), 'pending')
  assert.equal(running(), true, 'Tidal made the start')
  await deleteStar()
  assert.equal(running(), false, 'the delete stopped it')
  assert.deepEqual(actions(), ['start', 'stop'])
  assert.deepEqual(owed(), [])
})

test('a start Tidal made but never answered, its sitting finished or gone while the call was out: the stop is made as the call ends', async t => {
  const { timer, id, open, finish, actions, nextStart, reached, onOwnStar, running, owed } = await startsAsked(t)
  // Done while the start is out: the finish has no timer to stop yet.
  const s = open()
  let held = nextStart({ lose: true, hold: true })
  timer.start(s, id)
  await reached(held)
  finish(s)
  const { word, stopped } = timer.finish(s, id, true)
  assert.equal(word, 'off')
  await stopped
  assert.equal(running(), true, 'not stopped yet')
  held.release()
  assert.equal(await timer.activity(s, id), 'off', 'its settle is over')
  assert.equal(running(), false, 'stopped as the call ended')
  assert.deepEqual(actions(), ['start', 'stop'])
  // Its star deleted while the start is out.
  const { s: g, deleteStar } = onOwnStar()
  held = nextStart({ lose: true, hold: true })
  timer.start(g, id)
  await reached(held)
  await deleteStar()
  held.release()
  assert.equal(await timer.activity(g, id), 'off', 'its settle is over, and it is gone')
  assert.equal(running(), false, 'stopped as the call ended')
  assert.deepEqual(actions(), ['start', 'stop', 'start', 'stop'])
  assert.deepEqual(owed(), [])
})

test('a start that never reached Tidal and was never answered: nothing is stopped, and a stop owed for it is dropped at the guarded read', async t => {
  const { tidal, subject, db, clock, timer, id, open, finish, actions, nextStart, reached, onOwnStar, running, owed, owns } = await startsAsked(t)
  // Done before the next ping: the guarded read finds no Blank timer, so nothing is sent and nothing is owed.
  const s = open()
  nextStart({ never: true })
  timer.start(s, id)
  assert.equal(await timer.activity(s, id), 'pending')
  finish(s)
  assert.equal(await timer.end(s, id, true), 'off')
  assert.deepEqual(actions(), [], 'nothing was started, and nothing is stopped')
  assert.equal(owns(s), 0)
  assert.deepEqual(owed(), [])
  // Its star deleted while the start is out, and Tidal down as the call ends: the stop is owed, as the start may have
  // been made. The sweep's guarded read finds no Blank timer and drops it, sending nothing.
  const { s: g, deleteStar } = onOwnStar()
  const held = nextStart({ never: true, hold: true })
  timer.start(g, id)
  await reached(held)
  await deleteStar()
  tidal.fail = 'network'
  held.release()
  assert.equal(await timer.activity(g, id), 'off')
  tidal.fail = null
  assert.deepEqual(owed(), [subject.id], 'owed, as the start may have been made')
  clock.at += 60 * MINUTE
  await sweepIdleSittings({ db, timer, now: clock.at })
  assert.deepEqual(owed(), [], 'dropped at the guarded read')
  assert.deepEqual(actions(), [])
  assert.equal(running(), false)
})

test('a later start that lands after its sitting has gone hands the timer to no sitting heard from more than two minutes before', async t => {
  const { tidal, db, clock, timer, id, topic, actions, nextStart, reached, onOwnStar, running, owns } = await startsAsked(t)
  // Tidal is down as S opens, and as A, on another star of the subject, opens a minute later: neither start is sent.
  tidal.fail = 'network'
  const { s, deleteStar } = onOwnStar()
  timer.start(s, id)
  assert.equal(await timer.activity(s, id), 'pending')
  clock.at += MINUTE
  const a = Number(db.run('insert into sittings (account_id, topic_id, started) values (?, ?, ?)', id, topic, clock.at).lastInsertRowid)
  timer.start(a, id)
  assert.equal(await timer.activity(a, id), 'pending')
  tidal.fail = null
  // The user went Back from A to S ("Carry on"). Minutes on, S's next ping starts the timer, and S's star is deleted (from the user's
  // other device) while that call is out.
  clock.at += 5 * MINUTE
  const held = nextStart({ hold: true })
  const ping = timer.activity(s, id)
  await reached(held)
  await deleteStar()
  held.release()
  assert.equal(await ping, 'off', 'S is gone')
  assert.equal(owns(a), 0, 'A, last heard from five minutes before, is not handed the timer')
  assert.equal(running(), false, 'the timer S began is stopped')
  assert.deepEqual(actions(), ['start', 'stop'])
})

test('a start Tidal answers with 404 (the subject is no longer there) is off, and is not tried again', async t => {
  const { tidal, user, subject, clock, timer, id, open, actions } = await sitting(t)
  tidal.deleteSubject(user.id, subject.id) // and Blank has not read that yet
  const s = open()
  assert.equal(timer.start(s, id), 'pending')
  assert.equal(await timer.activity(s, id), 'off')
  clock.at += ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(s, id), 'off')
  assert.deepEqual(actions(), ['start'], 'the one start, answered 404')
})

test('once a read finds the subject deleted in Tidal, a sitting still pending says off', async t => {
  const { tidal, user, subject, clock, study, timer, id, open, finish } = await sitting(t)
  const s = open()
  tidal.fail = 'network'
  timer.start(s, id)
  assert.equal(await timer.activity(s, id), 'pending')
  tidal.fail = null
  tidal.deleteSubject(user.id, subject.id)
  clock.at += STUDY_EVERY_MS
  await study.refresh(id)
  assert.equal(await timer.activity(s, id), 'off')
  clock.at += ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(s, id), 'off')
  finish(s)
  assert.equal(await timer.end(s, id, true), 'off')
})

test("while a sitting is off Blank only looks at the timer: another subject's timer is neither kept going nor woken", async t => {
  const { tidal, user, subject, clock, timer, id, open, activity } = await sitting(t)
  const other = tidal.addSubject(user.id, { name: 'CSC2031 Security' })
  const s = open()
  timer.start(s, id)
  assert.equal(await timer.activity(s, id), 'counting')
  tidal.startTimer(user.id, other.id, { source: 'notes' })
  clock.at += ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(s, id), 'off', 'passed on while counting, and heard the timer had moved')
  assert.equal(activity(), 1)
  // Notes' timer pauses for being idle. Blank's sitting, off now, must not keep it going or wake it.
  Object.assign(tidal.studyOf(user.id).timer, { paused: true, idle: true, runningSince: null })
  clock.at += ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(s, id), 'off')
  assert.equal(activity(), 1, 'no activity passed on while off')
  assert.equal(tidal.studyOf(user.id).timer.paused, true)
  // Back on the subject (from Tidal itself): the look shows it, and from then on activity is passed on again.
  tidal.startTimer(user.id, subject.id)
  clock.at += ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(s, id), 'counting')
  assert.equal(activity(), 1)
  clock.at += ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(s, id), 'counting')
  assert.equal(activity(), 2)
})

test('a sitting that has ended or cannot count in Tidal asks Tidal nothing, and every write is its own account\'s', async t => {
  const { tidal, db, clock, timer, id, open, finish, signIn, activity } = await sitting(t)
  const s = open()
  timer.start(s, id)
  await timer.activity(s, id)
  finish(s)
  clock.at += 2 * ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(s, id), 'off')
  // A topic on a subject that has no Tidal id (Blank's own) never counts in Tidal.
  const mine = Number(db.run(`insert into subjects (account_id, code, name, colour) values (?, 'OWN1001', '', '#ffffff')`, id).lastInsertRowid)
  const ownTopic = addTopic(db, id, mine, 'Own')
  const own = Number(db.run('insert into sittings (account_id, topic_id, started) values (?, ?, ?)', id, ownTopic, clock.at).lastInsertRowid)
  assert.equal(timer.start(own, id), 'off')
  clock.at += 2 * ACTIVITY_EVERY_MS
  assert.equal(await timer.activity(own, id), 'off')
  assert.equal(activity(), 0)
  // Another account's sitting number changes nothing of this one's, through any of the three.
  const stranger = await signIn(tidal.addAccount().id)
  const live = open()
  timer.start(live, id)
  await timer.activity(live, id)
  const before = JSON.stringify(db.get('select * from sittings where id = ?', live))
  clock.at += 2 * ACTIVITY_EVERY_MS
  assert.equal(timer.start(live, stranger), 'off')
  assert.equal(await timer.activity(live, stranger), 'off')
  assert.equal(await timer.end(live, stranger, true), 'off')
  assert.equal(JSON.stringify(db.get('select * from sittings where id = ?', live)), before)
})

test('finishing stops the timer only when this sitting started it; a stop that failed is tried again by a finish again, and nothing else changes', async t => {
  const { tidal, db, user, timer, id, open, finish, actions } = await sitting(t)
  const s = open()
  timer.start(s, id)
  await timer.activity(s, id)
  finish(s)
  tidal.fail = 500
  assert.equal(await timer.end(s, id, true), 'counted', 'what Tidal said last')
  assert.equal(tidal.studyOf(user.id).timer.active, true, 'the stop did not go through')
  tidal.fail = null
  assert.equal(await timer.end(s, id, false), 'counted')
  assert.equal(tidal.studyOf(user.id).timer.active, false)
  assert.deepEqual(actions(), ['start', 'stop'], 'the read before the first stop was answered with 500, so no stop was sent; the finish again read and stopped')
  const calls = tidal.seen.length
  assert.equal(await timer.end(s, id, false), 'counted')
  assert.equal(tidal.seen.length, calls, 'stopped once: nothing more to do')
  assert.equal(db.get('select tidal_started from sittings where id = ?', s).tidal_started, 0)
})

test("a finish reads Tidal's timer before it stops it: one replaced in Tidal with no ping since is left running, and the sitting gives it up", async t => {
  const { tidal, user, subject, db, timer, id, open, finish, actions } = await sitting(t)
  const other = tidal.addSubject(user.id, { name: 'CSC2031 Security' })
  const owns = s => db.get('select tidal_started from sittings where id = ?', s).tidal_started
  const now = () => tidal.studyOf(user.id).timer
  // Tidal's own timer (paper study) or Notes', on the subject or another, started there with nothing from Blank since.
  for (const [source, on] of [[null, subject], [null, other], ['notes', subject], ['notes', other]]) {
    tidal.timer(user.id, 'blank', { action: 'stop' })
    const s = open()
    timer.start(s, id)
    assert.equal(await timer.activity(s, id), 'counting')
    assert.equal(owns(s), 1)
    tidal.startTimer(user.id, on.id, { source })
    finish(s)
    assert.equal(await timer.end(s, id, true), 'counted', 'what Tidal said last')
    assert.deepEqual([now().active, now().source, now().subjectId], [true, source, on.id], `${source ?? 'Tidal'} on ${on.name} runs on`)
    assert.equal(owns(s), 0, 'not its timer any more')
  }
  assert.deepEqual(actions(), ['start', 'start', 'start', 'start'], 'no stop was sent')
})

test("left by Back, then another star of the subject: the timer Blank started is carried on, and the new sitting's Done stops it", async t => {
  const { tidal, user, subject, db, row, clock, timer, id, open, actions } = await sitting(t)
  const owns = s => db.get('select tidal_started from sittings where id = ?', s).tidal_started
  // As the route does: someone at the sitting is kept as its last activity, then the ping.
  const ping = s => {
    db.run('update sittings set active_at = ? where id = ?', clock.at, s)
    return timer.activity(s, id)
  }
  const first = open()
  timer.start(first, id)
  assert.equal(await ping(first), 'counting')
  // Back: the first sitting stays open with nobody at it. Five minutes on (inside Tidal's idle time), another star.
  clock.at += 5 * MINUTE
  const prim = addTopic(db, id, row(subject.id).id, 'Prim')
  const second = Number(db.run('insert into sittings (account_id, topic_id, started) values (?, ?, ?)', id, prim, clock.at).lastInsertRowid)
  timer.start(second, id)
  assert.equal(await ping(second), 'counting')
  assert.deepEqual([owns(first), owns(second)], [1, 0], 'carried on, not started')
  clock.at += 20 * MINUTE
  assert.equal(await ping(second), 'counting')
  db.run('update sittings set ended = ? where id = ?', clock.at, second)
  assert.equal(await timer.end(second, id, true), 'counted')
  assert.equal(tidal.studyOf(user.id).timer.active, false, 'its Done stopped the timer Blank started')
  assert.deepEqual(actions(), ['start', 'stop'])
  assert.deepEqual([owns(first), owns(second)], [0, 0])
  // The first, finished later (by the sweep), has nothing left to stop.
  db.run('update sittings set ended = ? where id = ?', clock.at, first)
  assert.equal(await timer.end(first, id, true), 'counted')
  assert.deepEqual(actions(), ['start', 'stop'])
})

/**
 * Star A's sitting starts the timer, and the user leaves it by Back (its last activity is the ping as the page hides). At once
 * the user opens star B of the same subject, whose sitting carries the timer on, and is at it for half a minute. A stays open.
 */
async function backThenAnother(t) {
  const rig = await sitting(t)
  const { tidal, user, subject, db, row, clock, timer, id, open } = rig
  // As the routes do: someone at the sitting is kept as its last activity, then the ping.
  const ping = s => {
    db.run('update sittings set active_at = ? where id = ?', clock.at, s)
    return timer.activity(s, id)
  }
  const owns = s => db.get('select tidal_started from sittings where id = ?', s).tidal_started
  const a = open()
  timer.start(a, id)
  assert.equal(await ping(a), 'counting')
  clock.at += 30_000
  assert.equal(await ping(a), 'counting', 'Back')
  clock.at += 5_000
  const prim = addTopic(db, id, row(subject.id).id, 'Prim')
  const b = Number(db.run('insert into sittings (account_id, topic_id, started) values (?, ?, ?)', id, prim, clock.at).lastInsertRowid)
  timer.start(b, id)
  assert.equal(await ping(b), 'counting')
  clock.at += 30_000
  assert.equal(await ping(b), 'counting')
  assert.deepEqual([owns(a), owns(b)], [1, 0], 'carried on, not started')
  clock.at += 10_000
  const running = () => tidal.studyOf(user.id).timer.active
  const owed = () => db.all('select subject from owed_stops where account_id = ?', id).map(o => o.subject)
  return { ...rig, a, b, prim, owns, running, owed }
}

test("left by Back, then another star of the subject sat and finished within a minute: its Done stops the timer, not handing it back to the first", async t => {
  const { db, timer, id, a, b, owns, running, finish, actions } = await backThenAnother(t)
  finish(b)
  assert.equal(await timer.end(b, id, true), 'counted')
  assert.equal(running(), false, "B's Done stopped the timer Blank started")
  assert.deepEqual(actions(), ['start', 'stop'])
  assert.deepEqual([owns(a), owns(b)], [0, 0], 'A was not handed it')
  assert.equal(db.get('select ended from sittings where id = ?', a).ended, null, 'A is still open')
})

test("left by Back, then another star of the subject opened and deleted within two minutes: the delete stops the timer, not handing it back to the first", async t => {
  const { db, timer, id, a, b, prim, owns, running, actions } = await backThenAnother(t)
  await timer.beforeDelete(prim, id)
  db.run('delete from topics where id = ? and account_id = ?', prim, id)
  assert.equal(db.get('select count(*) as n from sittings where id = ?', b).n, 0, 'B went with its star')
  assert.equal(running(), false, 'the delete stopped the timer Blank started')
  assert.deepEqual(actions(), ['start', 'stop'])
  assert.equal(owns(a), 0, 'A was not handed it')
})

test("left by Back, then another star of the subject finished within a minute while Tidal is down: the sweep's retry stops the timer, and the first is never handed it", async t => {
  const { subject, db, clock, timer, id, a, b, owns, running, owed, finish, actions, tidal } = await backThenAnother(t)
  tidal.fail = 'network'
  finish(b)
  assert.equal(await timer.end(b, id, true), 'counted')
  tidal.fail = null
  assert.deepEqual(owed(), [subject.id], 'the stop is owed')
  assert.equal(running(), true, 'the stop did not reach Tidal')
  assert.equal(owns(a), 0, 'A was not handed it at the Done')
  // Tidal is up again by the sweep an hour on; A has sent nothing since before B began.
  clock.at += 60 * MINUTE
  assert.deepEqual(await sweepIdleSittings({ db, timer, now: clock.at }), [], 'A stays open')
  assert.equal(running(), false, "the sweep's retry stopped the timer")
  assert.deepEqual(owed(), [])
  assert.deepEqual(actions(), ['start', 'stop'])
  assert.equal(owns(a), 0, 'A was not handed it by the retry')
})

/**
 * The sitting rig, with what the activity route does with a page's word (`heard`): it is kept on the sitting, as a leave
 * when the page says it is leaving (it unmounts inside the app: Back, a link, any other page), then the timer is told.
 * `opened`: the page has just opened the sitting (its pings say so until one is answered). `onPrim()` opens a sitting on
 * a second star of the subject: the other device's, or the one gone to by Back.
 */
async function leaves(t) {
  const rig = await sitting(t)
  const { tidal, user, subject, db, row, clock, timer, id } = rig
  const heard = (s, { leaving = false, opened = false } = {}) => {
    const { back } = keepActivity(db, id, s, clock.at, { leaving, opened })
    return timer.activity(s, id, { leaving, back })
  }
  const prim = addTopic(db, id, row(subject.id).id, 'Prim')
  const onPrim = () => Number(db.run('insert into sittings (account_id, topic_id, started, active_at) values (?, ?, ?, ?)',
    id, prim, clock.at, clock.at).lastInsertRowid)
  const owns = s => db.get('select tidal_started from sittings where id = ?', s).tidal_started
  const running = () => tidal.studyOf(user.id).timer.active
  return { ...rig, heard, onPrim, owns, running }
}

test("one device: A, Back to B, then back to A, whose Done comes within two minutes of B's last: B, left, is not handed the timer, and the Done stops it", async t => {
  const { clock, timer, id, open, finish, actions, heard, onPrim, owns, running } = await leaves(t)
  const a = open()
  timer.start(a, id)
  assert.equal(await heard(a), 'counting')
  clock.at += 30_000
  assert.equal(await heard(a, { leaving: true }), 'counting', 'Back')
  clock.at += 5_000
  const b = onPrim()
  timer.start(b, id)
  assert.equal(await heard(b), 'counting')
  assert.deepEqual([owns(a), owns(b)], [1, 0], 'carried on, not started')
  clock.at += 30_000
  assert.equal(await heard(b, { leaving: true }), 'counting', 'Back to A')
  clock.at += 5_000
  assert.equal(await heard(a, { opened: true }), 'counting', '"Carry on"')
  clock.at += MINUTE
  finish(a)
  assert.equal(await timer.end(a, id, true), 'counted')
  assert.equal(owns(b), 0, 'B, left by Back, is not handed the timer')
  assert.equal(running(), false, "A's Done stopped it")
  assert.deepEqual(actions(), ['start', 'stop'])
})

test("two devices: the phone left by Back within two minutes of the PC's Done is not handed the timer, and the Done stops it", async t => {
  const { clock, timer, id, open, finish, actions, heard, onPrim, owns, running } = await leaves(t)
  const pc = open()
  timer.start(pc, id)
  assert.equal(await heard(pc), 'counting')
  clock.at += MINUTE
  const phone = onPrim()
  timer.start(phone, id)
  assert.equal(await heard(phone), 'counting')
  clock.at += 30_000
  await heard(phone, { leaving: true })
  clock.at += 30_000
  assert.equal(await heard(pc), 'counting')
  finish(pc)
  assert.equal(await timer.end(pc, id, true), 'counted')
  assert.equal(owns(phone), 0, 'the phone, left by Back, is not handed it')
  assert.equal(running(), false, "the PC's Done stopped it")
  assert.deepEqual(actions(), ['start', 'stop'])
})

test("two devices: the phone still pinging is handed the timer at the PC's Done, and its own Done stops it", async t => {
  const { clock, timer, id, open, finish, actions, heard, onPrim, owns, running } = await leaves(t)
  const pc = open()
  timer.start(pc, id)
  assert.equal(await heard(pc), 'counting')
  clock.at += MINUTE
  const phone = onPrim()
  timer.start(phone, id)
  assert.equal(await heard(phone), 'counting')
  clock.at += 30_000
  await heard(phone)
  clock.at += 30_000
  assert.equal(await heard(pc), 'counting')
  finish(pc)
  assert.equal(await timer.end(pc, id, true), 'counted')
  assert.equal(owns(phone), 1, 'the phone is handed it')
  assert.equal(running(), true, "the phone's time still counts")
  assert.deepEqual(actions(), ['start'])
  clock.at += MINUTE
  finish(phone)
  assert.equal(await timer.end(phone, id, true), 'counted')
  assert.equal(running(), false, "the phone's Done stopped it")
  assert.deepEqual(actions(), ['start', 'stop'])
})

test("two devices: the owner left by Back after the phone's sitting began: the phone's takes the timer over at its Done, and stops it", async t => {
  const { clock, timer, id, open, finish, actions, heard, onPrim, owns, running } = await leaves(t)
  const pc = open()
  timer.start(pc, id)
  assert.equal(await heard(pc), 'counting')
  clock.at += MINUTE
  const phone = onPrim()
  timer.start(phone, id)
  assert.equal(await heard(phone), 'counting')
  clock.at += 30_000
  await heard(pc, { leaving: true })
  clock.at += 30_000
  assert.equal(await heard(phone), 'counting')
  finish(phone)
  assert.equal(await timer.end(phone, id, true), 'counted')
  assert.equal(running(), false, "the phone's Done stopped it")
  assert.deepEqual(actions(), ['start', 'stop'])
  assert.deepEqual([owns(pc), owns(phone)], [0, 0])
})

test('a leave followed by a ping counts as in use again: handed the timer at the other sitting\'s Done, and keeping it at the other\'s finish', async t => {
  const { clock, timer, id, topic, db, finish, actions, heard, onPrim, owns, running } = await leaves(t)
  const at = () => Number(db.run('insert into sittings (account_id, topic_id, started, active_at) values (?, ?, ?, ?)', id, topic, clock.at, clock.at).lastInsertRowid)
  const pc = at()
  timer.start(pc, id)
  assert.equal(await heard(pc), 'counting')
  clock.at += MINUTE
  const phone = onPrim()
  timer.start(phone, id)
  assert.equal(await heard(phone), 'counting')
  // The phone is left, and someone is at it again: the PC's Done hands it the timer.
  clock.at += 20_000
  await heard(phone, { leaving: true })
  clock.at += 20_000
  assert.equal(await heard(phone), 'counting')
  clock.at += 20_000
  assert.equal(await heard(pc), 'counting')
  finish(pc)
  assert.equal(await timer.end(pc, id, true), 'counted')
  assert.deepEqual([owns(pc), owns(phone)], [0, 1], 'the phone is handed it')
  assert.equal(running(), true)
  // A new sitting on the PC carries it on. The phone, the owner now, is left and someone is at it again since: the PC's
  // Done doesn't take the timer over, so it still counts for the phone.
  clock.at += MINUTE
  const again = at()
  timer.start(again, id)
  assert.equal(await heard(again), 'counting')
  clock.at += 20_000
  await heard(phone, { leaving: true })
  clock.at += 20_000
  assert.equal(await heard(phone), 'counting')
  finish(again)
  assert.equal(await timer.end(again, id, true), 'counted')
  assert.deepEqual([owns(again), owns(phone)], [0, 1], 'not taken over')
  assert.equal(running(), true, "the phone's time still counts")
  assert.deepEqual(actions(), ['start'])
})

test('a sitting left by Back and opened again ("Carry on") after the timer was stopped meanwhile counts again, as a new start would', async t => {
  const { clock, timer, id, open, finish, actions, heard, onPrim, owns, running } = await leaves(t)
  const a = open()
  timer.start(a, id)
  assert.equal(await heard(a), 'counting')
  clock.at += 30_000
  await heard(a, { leaving: true })
  // Back, then another star of the subject, sat and finished: its Done takes the timer over and stops it.
  clock.at += 5_000
  const b = onPrim()
  timer.start(b, id)
  assert.equal(await heard(b), 'counting')
  clock.at += 30_000
  assert.equal(await heard(b), 'counting')
  finish(b)
  assert.equal(await timer.end(b, id, true), 'counted')
  assert.equal(running(), false)
  assert.deepEqual(actions(), ['start', 'stop'])
  // "Carry on" at A: the reopened page's first ping settles it again, which starts the timer.
  clock.at += 30_000
  assert.equal(await heard(a, { opened: true }), 'counting', 'counting again')
  assert.equal(running(), true)
  assert.equal(owns(a), 1, "A's own start, so A's to stop")
  assert.deepEqual(actions(), ['start', 'stop', 'start'])
  clock.at += MINUTE
  finish(a)
  assert.equal(await timer.end(a, id, true), 'counted')
  assert.equal(running(), false)
  assert.deepEqual(actions(), ['start', 'stop', 'start', 'stop'])
})

test("one sitting on two pages: the phone's page leaves, and the PC page's ping sends no start: another app's timer started meanwhile runs on", async t => {
  const { tidal, user, clock, timer, id, open, actions, heard, owns } = await leaves(t)
  const other = tidal.addSubject(user.id, { name: 'CSC2031 Security' })
  // A starts the timer on the PC's page. On the phone the user carries A on, then goes Back.
  const a = open()
  timer.start(a, id)
  assert.equal(await heard(a, { opened: true }), 'counting', "the PC's page")
  clock.at += 30_000
  assert.equal(await heard(a, { opened: true }), 'counting', "the phone's page, carrying A on")
  clock.at += 30_000
  await heard(a, { leaving: true })
  // The user starts Notes' timer on another subject; the PC's page, still on the read step, pings a minute on.
  tidal.startTimer(user.id, other.id, { source: 'notes' })
  clock.at += MINUTE
  assert.equal(await heard(a), 'off', "Notes' timer runs")
  assert.deepEqual(actions(), ['start'], 'no start is sent')
  const now = tidal.studyOf(user.id).timer
  assert.deepEqual([now.active, now.source, now.subjectId], [true, 'notes', other.id], "Notes' timer runs on")
  assert.equal(owns(a), 0)
})

test("after a leave only the page that opens the sitting again settles it again: another page's ping starts nothing, the reopened page's does", async t => {
  const { clock, timer, id, open, finish, actions, heard, onPrim, owns, running } = await leaves(t)
  const a = open()
  timer.start(a, id)
  assert.equal(await heard(a, { opened: true }), 'counting', "the PC's page")
  clock.at += 30_000
  assert.equal(await heard(a, { opened: true }), 'counting', "the phone's page, carrying A on")
  clock.at += 30_000
  await heard(a, { leaving: true })
  // Back on the phone, then another star of the subject, sat and finished: its Done takes the timer over and stops it.
  clock.at += 5_000
  const b = onPrim()
  timer.start(b, id)
  assert.equal(await heard(b, { opened: true }), 'counting')
  clock.at += 30_000
  finish(b)
  assert.equal(await timer.end(b, id, true), 'counted')
  assert.equal(running(), false)
  // The PC's page, still on A's read step, pings: not a return, so nothing is started.
  clock.at += 30_000
  assert.equal(await heard(a), 'off')
  assert.equal(running(), false)
  assert.deepEqual(actions(), ['start', 'stop'])
  // The user leaves A on the PC as well, and later opens it again on the phone ("Carry on"): that page's first ping settles it
  // again, and it counts again.
  clock.at += 10_000
  await heard(a, { leaving: true })
  clock.at += 5 * MINUTE
  assert.equal(await heard(a, { opened: true }), 'counting', 'counting again')
  assert.equal(running(), true)
  assert.equal(owns(a), 1)
  assert.deepEqual(actions(), ['start', 'stop', 'start'])
})

test("an idle-paused Blank timer woken by another app's activity: Done stops it while it is still Blank's, and leaves it once it is not", async t => {
  const { tidal, user, subject, clock, timer, id, open, finish, actions } = await sitting(t)
  // The fake on the test's clock, so Tidal's idle pause comes when it would.
  tidal.now = () => clock.at
  const now = () => tidal.studyOf(user.id).timer
  const a = open()
  timer.start(a, id)
  assert.equal(await timer.activity(a, id), 'counting')
  // The phone asleep, nothing sent: Tidal pauses Blank's timer after its 10 minutes. The user opens Notes, which carries it on.
  clock.at += 11 * MINUTE
  assert.deepEqual([now().paused, now().idle], [true, true])
  tidal.activity(user.id)
  assert.deepEqual([now().active, now().paused, now().source, now().subjectId], [true, false, 'blank', subject.id])
  finish(a)
  assert.equal(await timer.end(a, id, true), 'counted')
  assert.equal(now().active, false, "still Blank's own: stopped")
  // Again, but once woken the user starts Notes' own timer: no longer Blank's, so it is left running.
  const b = open()
  timer.start(b, id)
  assert.equal(await timer.activity(b, id), 'counting')
  clock.at += 11 * MINUTE
  assert.equal(now().idle, true)
  tidal.activity(user.id)
  tidal.startTimer(user.id, subject.id, { source: 'notes' })
  finish(b)
  assert.equal(await timer.end(b, id, true), 'counted')
  assert.deepEqual([now().active, now().source], [true, 'notes'])
  assert.deepEqual(actions(), ['start', 'stop', 'start'])
})

/* ---------- The routes, on the real server ---------- */

let tidal
let blank
before(async () => {
  tidal = await startFakeTidal()
  tidal.addAccount({ id: ADMIN_ID, username: 'nathaniel', displayName: 'Nathaniel' })
  blank = await startBlank({ BLANK_PREVIEW: '1' }, { tidal })
})
after(async () => {
  await blank?.stop()
  await tidal?.close()
})

/** A Tidal account with a subject, signed in, its subjects read, and one topic in that subject. */
async function readyToSit(t, { topicName = 'Bellman-Ford' } = {}) {
  t.after(() => Object.assign(tidal, { fail: null, delay: 0 }))
  const user = tidal.addAccount()
  const subject = tidal.addSubject(user.id, { name: 'CSC2032 Algorithms', color: '#45e6cf' })
  const other = tidal.addSubject(user.id, { name: 'CSC2031 Security', color: '#56e896' })
  const cookie = await signInAs(blank, tidal, user.id)
  const home = await api(blank, cookie, 'GET', '/home')
  assert.equal(home.status, 200)
  const subjectId = home.json.subjects.find(s => s.code === 'CSC2032').id
  const topic = await api(blank, cookie, 'POST', '/topics', { subjectId, name: topicName, selection: null, points: [{ id: 'a', text: 'Relax every edge' }] })
  assert.equal(topic.status, 201)
  // What Blank asked this account's timer to do (the activity it passed on left out), and the timer as Tidal has it.
  const actions = () => tidal.seen.filter(r => r.method === 'POST' && r.path === '/internal/timer' && r.accountId === user.id && r.body?.action !== 'activity')
    .map(r => r.body)
  const timerOf = () => tidal.studyOf(user.id).timer
  return { user, subject, other, cookie, subjectId, topicId: topic.json.id, actions, timerOf }
}

const startSitting = (cookie, topicId) => api(blank, cookie, 'POST', '/sittings', { topicId })
const ping = (cookie, id) => api(blank, cookie, 'POST', `/sittings/${id}/activity`, {})
const endSitting = (cookie, id, seconds = 600) => api(blank, cookie, 'POST', `/sittings/${id}/end`, { seconds })
const roundOn = (cookie, id) => api(blank, cookie, 'POST', `/sittings/${id}/rounds`, { kind: 'full', mode: 'typed', attempt: 'x', results: { a: 1 } })
/** Makes the sitting's next activity due, as a minute going by would. */
async function due(id) {
  (await blank.db()).prepare('update sittings set tidal_activity_at = ? where id = ?').run(Date.now() - 61_000, id)
}
const verbs = list => list.map(body => body.action)
/** Waits (up to 5 seconds) until `seen()` holds: for what Blank does with Tidal behind an answer it has given. */
async function until(seen, what) {
  for (const end = Date.now() + 5_000; !(await seen());) {
    if (Date.now() > end) assert.fail(`Waited 5 seconds for ${what}.`)
    await sleep(20)
  }
}
/** Waits until the stop behind a finish is over: the sitting no longer has Tidal's timer (or is gone), and no stop of its account is owed. */
const stopOver = async id => until(async () => {
  const db = await blank.db()
  const row = db.prepare('select account_id, tidal_started from sittings where id = ?').get(id)
  return !row?.tidal_started && !(row && db.prepare('select 1 from owed_stops where account_id = ?').get(row.account_id))
}, 'the stop behind the finish')

test('the pages read Tidal\'s subjects and exams after sign-in: codes, names, colours and the next exam', async t => {
  t.after(() => Object.assign(tidal, { fail: null, delay: 0 }))
  const user = tidal.addAccount()
  const algo = tidal.addSubject(user.id, { name: 'CSC2032 Algorithm Design and Analysis', color: '#45E6CF' })
  tidal.addSubject(user.id, { name: 'Philosophy', color: '#b592ff' })
  const at = Date.now() + 30 * DAY
  tidal.addExam(user.id, { name: 'CSC2032 written exam', subjectId: algo.id, at, location: 'Hall A', durationMin: 120 })
  const cookie = await signInAs(blank, tidal, user.id)
  const home = (await api(blank, cookie, 'GET', '/home')).json
  assert.deepEqual(home.subjects.map(s => [s.code, s.name, s.colour, s.gone]), [
    ['CSC2032', 'Algorithm Design and Analysis', '#45e6cf', false],
    ['Philosophy', '', '#b592ff', false],
  ])
  assert.equal(home.nextExam.name, 'CSC2032 written exam')
  assert.equal(home.nextExam.at, at)
  assert.equal(home.nextExam.subjectId, home.subjects[0].id)
  assert.equal(home.nextExam.days, 30)
  assert.equal((await api(blank, cookie, 'GET', '/sky')).json.subjects.length, 2)
  assert.equal((await api(blank, cookie, 'GET', '/sources')).json.subjects.length, 2)
  assert.equal(tidal.seen.filter(r => r.path === '/internal/study/blank' && r.accountId === user.id).length, 1, 'read once for all of them')
})

test('when Tidal is slow the page is answered from the stored copy without waiting for it', async t => {
  t.after(() => Object.assign(tidal, { fail: null, delay: 0 }))
  const user = tidal.addAccount()
  tidal.addSubject(user.id, { name: 'CSC2032 Algorithms' })
  const cookie = await signInAs(blank, tidal, user.id)
  assert.equal((await api(blank, cookie, 'GET', '/home')).json.subjects.length, 1)
  // Signing in again makes a read due at once; Tidal takes 6 seconds over it.
  tidal.addSubject(user.id, { name: 'CSC2031 Security' })
  const again = await signInAs(blank, tidal, user.id)
  tidal.delay = 6_000
  const began = Date.now()
  const home = await api(blank, again, 'GET', '/home')
  const took = Date.now() - began
  assert.equal(home.status, 200)
  assert.equal(home.json.subjects.length, 1, 'the stored copy')
  assert.ok(took < 5_000, `answered after ${took} ms`)
})

test("a sitting starts Tidal's timer on the topic's subject with the topic's name, and finishing stops it", async t => {
  const { subject, cookie, topicId, actions, timerOf } = await readyToSit(t)
  const start = await startSitting(cookie, topicId)
  assert.equal(start.status, 201)
  assert.deepEqual(Object.keys(start.json).sort(), ['id', 'tidal'])
  assert.equal(start.json.tidal, 'pending')
  assert.deepEqual((await ping(cookie, start.json.id)).json, { ok: true, tidal: 'counting' })
  assert.deepEqual(actions(), [{ app: 'blank', action: 'start', subjectId: subject.id, detail: 'Bellman-Ford' }])
  assert.deepEqual([timerOf().active, timerOf().subjectId, timerOf().source, timerOf().detail], [true, subject.id, 'blank', 'Bellman-Ford'])
  assert.equal((await roundOn(cookie, start.json.id)).status, 201)
  const end = await endSitting(cookie, start.json.id)
  assert.equal(end.status, 200)
  assert.equal(end.json.tidal, 'counted')
  assert.equal(end.json.after.stage, 'shining')
  await stopOver(start.json.id)
  assert.deepEqual(verbs(actions()), ['start', 'stop'])
  assert.equal(timerOf().active, false)
  // Finishing again changes nothing, in Tidal too.
  const again = await endSitting(cookie, start.json.id)
  assert.equal(again.json.tidal, 'counted')
  assert.deepEqual(verbs(actions()), ['start', 'stop'])
})

test("a live timer on that subject is carried on and never stopped; a paused one is resumed, and is the sitting's to stop only if Blank's", async t => {
  const { user, subject, cookie, topicId, actions, timerOf } = await readyToSit(t)
  // Tidal's own timer, running: carried on, nothing sent, left running.
  tidal.startTimer(user.id, subject.id, { detail: 'Reading' })
  const carried = await startSitting(cookie, topicId)
  assert.equal((await ping(cookie, carried.json.id)).json.tidal, 'counting')
  assert.deepEqual(actions(), [], 'nothing sent: it already runs')
  assert.equal((await endSitting(cookie, carried.json.id)).json.tidal, 'counted')
  await stopOver(carried.json.id)
  assert.deepEqual(actions(), [])
  assert.deepEqual([timerOf().active, timerOf().source, timerOf().detail], [true, null, 'Reading'])

  // Notes' timer, paused: Blank's start resumes it, but it stays Notes'.
  tidal.startTimer(user.id, subject.id, { source: 'notes', paused: true })
  const resumed = await startSitting(cookie, topicId)
  assert.equal((await ping(cookie, resumed.json.id)).json.tidal, 'counting')
  assert.deepEqual(verbs(actions()), ['start'])
  assert.deepEqual([timerOf().active, timerOf().paused, timerOf().source], [true, false, 'notes'])
  await endSitting(cookie, resumed.json.id)
  await stopOver(resumed.json.id)
  assert.deepEqual(verbs(actions()), ['start'], 'Blank did not start it, so it is not stopped')
  assert.equal(timerOf().active, true)

  // Blank's own timer, paused for being idle: the start that resumes it makes it this sitting's to stop.
  tidal.startTimer(user.id, subject.id, { source: 'blank', paused: true })
  const woken = await startSitting(cookie, topicId)
  assert.equal((await ping(cookie, woken.json.id)).json.tidal, 'counting')
  await endSitting(cookie, woken.json.id)
  await stopOver(woken.json.id)
  assert.deepEqual(verbs(actions()), ['start', 'start', 'stop'])
  assert.equal(timerOf().active, false)
})

test("two sittings on one subject: the phone's Done leaves the timer the PC started running while the PC is in use, and the PC's Done stops it", async t => {
  const { user, cookie, topicId, actions, timerOf } = await readyToSit(t)
  const phone = await signInAs(blank, tidal, user.id)
  const pc = await startSitting(cookie, topicId)
  assert.equal((await ping(cookie, pc.json.id)).json.tidal, 'counting')
  const mobile = await startSitting(phone, topicId)
  assert.equal((await ping(phone, mobile.json.id)).json.tidal, 'counting')
  assert.deepEqual(verbs(actions()), ['start'], 'the phone carried on the timer the PC started')
  // The PC is in use: its page pings.
  await sleep(5)
  assert.equal((await ping(cookie, pc.json.id)).json.tidal, 'counting')
  const phoneDone = await endSitting(phone, mobile.json.id)
  assert.equal(phoneDone.json.tidal, 'counted')
  await stopOver(mobile.json.id)
  assert.deepEqual(verbs(actions()), ['start'])
  assert.deepEqual([timerOf().active, timerOf().source], [true, 'blank'], 'still running for the PC')
  await due(pc.json.id)
  assert.equal((await ping(cookie, pc.json.id)).json.tidal, 'counting')
  const pcDone = await endSitting(cookie, pc.json.id)
  assert.equal(pcDone.json.tidal, 'counted')
  await stopOver(pc.json.id)
  assert.deepEqual(verbs(actions()), ['start', 'stop'])
  assert.equal(timerOf().active, false)
})

test('a page left inside the app says so: not in use until heard from again, and back at it after the timer was stopped meanwhile, it counts again', async t => {
  const { cookie, subjectId, topicId, actions, timerOf } = await readyToSit(t)
  const stored = async id => (await blank.db()).prepare('select * from sittings where id = ?').get(id)
  const say = (id, body) => api(blank, cookie, 'POST', `/sittings/${id}/activity`, body)
  const a = (await startSitting(cookie, topicId)).json.id
  assert.equal((await ping(cookie, a)).json.tidal, 'counting')
  // Back: the leave carries the clock, as a ping does, and asks Tidal nothing.
  const left = await say(a, { seconds: 42, target: 0, leaving: true })
  assert.deepEqual([left.status, left.json], [200, { ok: true, tidal: 'counting' }])
  const kept = await stored(a)
  assert.equal(kept.elapsed, 42)
  assert.equal(typeof kept.left_at, 'number', 'kept as left')
  // Anything but true or false is a 400 and changes nothing, for `leaving` and for `opened` alike.
  for (const v of [1, 'yes', null, {}]) {
    assert.equal((await say(a, { leaving: v })).status, 400, `leaving ${JSON.stringify(v)}`)
    assert.equal((await say(a, { opened: v })).status, 400, `opened ${JSON.stringify(v)}`)
  }
  assert.deepEqual(await stored(a), kept)
  // Another star of the subject carries the timer on, and its Done stops it: A, left, is not in use.
  const prim = await api(blank, cookie, 'POST', '/topics', { subjectId, name: 'Prim', selection: null, points: [{ id: 'a', text: 'Grow a tree' }] })
  const b = (await startSitting(cookie, prim.json.id)).json.id
  assert.equal((await ping(cookie, b)).json.tidal, 'counting')
  assert.equal((await endSitting(cookie, b)).json.tidal, 'counted')
  await stopOver(b)
  assert.deepEqual(verbs(actions()), ['start', 'stop'])
  assert.equal(timerOf().active, false)
  // "Carry on": the reopened page's first ping says so, which brings A back, and it counts again.
  assert.equal((await say(a, { opened: true })).json.tidal, 'counting')
  assert.equal((await stored(a)).left_at, null)
  assert.deepEqual(verbs(actions()), ['start', 'stop', 'start'])
  assert.deepEqual([timerOf().active, timerOf().source], [true, 'blank'])
  assert.equal((await endSitting(cookie, a)).json.tidal, 'counted')
  await stopOver(a)
  assert.equal(timerOf().active, false)
})

test("a timer on another subject is ended by Tidal as Blank's starts, and Blank stops its own; one that has moved on is left alone", async t => {
  const { user, subject, other, cookie, topicId, actions, timerOf } = await readyToSit(t)
  tidal.startTimer(user.id, other.id, { source: 'notes' })
  const start = await startSitting(cookie, topicId)
  assert.equal((await ping(cookie, start.json.id)).json.tidal, 'counting')
  assert.deepEqual([timerOf().subjectId, timerOf().source], [subject.id, 'blank'])
  assert.equal((await endSitting(cookie, start.json.id)).json.tidal, 'counted')
  await stopOver(start.json.id)
  assert.deepEqual(verbs(actions()), ['start', 'stop'])

  // Blank starts it, then the person moves to Notes on another subject. The page's next activity hears it from Tidal: the
  // sitting is off, and Notes' timer is not Blank's to stop.
  const next = await startSitting(cookie, topicId)
  assert.equal((await ping(cookie, next.json.id)).json.tidal, 'counting')
  tidal.startTimer(user.id, other.id, { source: 'notes' })
  await due(next.json.id)
  assert.equal((await ping(cookie, next.json.id)).json.tidal, 'off')
  assert.equal((await endSitting(cookie, next.json.id)).json.tidal, 'off')
  assert.deepEqual(verbs(actions()), ['start', 'stop', 'start'])
  assert.deepEqual([timerOf().active, timerOf().subjectId, timerOf().source], [true, other.id, 'notes'])
})

test('activity is passed on at most once a minute, and only for a sitting that goes on', async t => {
  const { user, cookie, topicId } = await readyToSit(t)
  const sent = () => tidal.seen.filter(r => r.path === '/internal/timer' && r.body?.action === 'activity' && r.accountId === user.id).length
  const start = await startSitting(cookie, topicId)
  const first = await ping(cookie, start.json.id)
  assert.equal(first.status, 200)
  assert.deepEqual(first.json, { ok: true, tidal: 'counting' })
  assert.equal(sent(), 0, 'asking Tidal at the start was this minute\'s call')
  await due(start.json.id)
  await ping(cookie, start.json.id)
  assert.equal(sent(), 1)
  await ping(cookie, start.json.id)
  await ping(cookie, start.json.id)
  assert.equal(sent(), 1)
  await due(start.json.id)
  await ping(cookie, start.json.id)
  assert.equal(sent(), 2)
  // Not another account's sitting, and not once it has ended.
  const stranger = await signInAs(blank, tidal, tidal.addAccount().id)
  assert.equal((await ping(stranger, start.json.id)).status, 404)
  await endSitting(cookie, start.json.id)
  await stopOver(start.json.id)
  await due(start.json.id)
  assert.deepEqual((await ping(cookie, start.json.id)).json, { ok: true, tidal: 'off' })
  assert.equal(sent(), 2)
  assert.equal((await ping(cookie, 999999)).status, 404)
})

test('Tidal down, failing or slow at the start: the start answers at once, the sitting works and saves, and it says off', async t => {
  const { user, cookie, topicId, actions, timerOf } = await readyToSit(t)
  const grant = (await blank.db()).prepare('select "grant" from accounts where tidal_id = ?').get(user.id).grant
  for (const fault of ['network', 500, 'slow']) {
    if (fault === 'slow') tidal.delay = 4_000
    else tidal.fail = fault
    const began = Date.now()
    const start = await startSitting(cookie, topicId)
    assert.ok(Date.now() - began < 1_500, `the start waited ${Date.now() - began} ms`)
    assert.equal(start.status, 201, String(fault))
    assert.equal(start.json.tidal, 'pending')
    // The first activity waits for the start to settle: Tidal never answered, so it is still pending.
    assert.deepEqual((await ping(cookie, start.json.id)).json, { ok: true, tidal: 'pending' })
    Object.assign(tidal, { fail: null, delay: 0 })
    assert.equal((await roundOn(cookie, start.json.id)).status, 201)
    const end = await endSitting(cookie, start.json.id, 300)
    assert.equal(end.status, 200)
    assert.equal(end.json.tidal, 'off')
    assert.equal(end.json.seconds, 300)
  }
  assert.deepEqual(actions(), [], 'nothing was started, so nothing is stopped')
  assert.equal(timerOf().active, false)
  // Each failure is in the log, and the grant never is.
  assert.match(blank.output(), /Tidal could not be reached to read the timer for account \d+ \(TypeError\)/)
  assert.match(blank.output(), /Tidal answered a request to read the timer for account \d+ with something unexpected \(500\)/)
  assert.match(blank.output(), /Tidal could not be reached to read the timer for account \d+ \(TimeoutError\)/)
  assert.ok(!blank.output().includes(grant))
})

test('Tidal failing at the finish: it is saved and says what Tidal said last, and a finish again tries the stop again', async t => {
  const { cookie, topicId, actions, timerOf } = await readyToSit(t)
  const db = await blank.db()
  const one = await startSitting(cookie, topicId)
  assert.equal((await ping(cookie, one.json.id)).json.tidal, 'counting')
  // A ping that fails keeps what Tidal said last.
  await due(one.json.id)
  tidal.fail = 'network'
  assert.deepEqual((await ping(cookie, one.json.id)).json, { ok: true, tidal: 'counting' })
  tidal.fail = 500
  const reads = () => tidal.seen.filter(r => r.method === 'GET' && r.path.startsWith('/internal/timer') && r.answered).length
  const readBefore = reads()
  const end = await endSitting(cookie, one.json.id, 120)
  assert.equal(end.status, 200)
  assert.equal(end.json.tidal, 'counted')
  assert.equal(db.prepare('select seconds from sittings where id = ?').get(one.json.id).seconds, 120)
  // Behind the answer, Blank reads the timer before any stop, and that read fails: no stop is sent, and one is owed.
  await until(() => reads() > readBefore, 'the read behind the finish')
  assert.deepEqual([timerOf().active, timerOf().source], [true, 'blank'], 'the stop did not reach Tidal')
  assert.deepEqual(verbs(actions()), ['start'])
  tidal.fail = null
  const again = await endSitting(cookie, one.json.id, 999)
  assert.equal(again.status, 200)
  assert.equal(again.json.tidal, 'counted')
  assert.equal(again.json.seconds, 120, 'nothing else changes')
  await stopOver(one.json.id)
  assert.equal(timerOf().active, false, 'the stop was tried again')
  assert.deepEqual(verbs(actions()), ['start', 'stop'])
  const timerCalls = () => tidal.seen.filter(r => r.path.startsWith('/internal/timer')).length
  const calls = timerCalls()
  assert.equal((await endSitting(cookie, one.json.id)).json.tidal, 'counted')
  assert.equal(timerCalls(), calls, 'stopped: a finish again asks Tidal nothing')
})

test('two finishes at once stop the timer once and give the same answer', async t => {
  const { cookie, topicId, actions } = await readyToSit(t)
  const start = await startSitting(cookie, topicId)
  await ping(cookie, start.json.id)
  tidal.delay = 200
  const [a, b] = await Promise.all([endSitting(cookie, start.json.id, 100), endSitting(cookie, start.json.id, 200)])
  assert.deepEqual([a.status, b.status], [200, 200])
  assert.deepEqual([a.json.tidal, b.json.tidal], ['counted', 'counted'])
  assert.equal(a.json.seconds, b.json.seconds)
  await stopOver(start.json.id)
  assert.deepEqual(verbs(actions()), ['start', 'stop'])
})

test('deleting a star mid-sitting stops the timer its sitting started, and leaves one Tidal runs for something else', async t => {
  const { user, subject, cookie, subjectId, topicId, actions, timerOf } = await readyToSit(t)
  const start = await startSitting(cookie, topicId)
  assert.equal((await ping(cookie, start.json.id)).json.tidal, 'counting')
  const gone = await api(blank, cookie, 'DELETE', `/topics/${topicId}`)
  assert.equal(gone.status, 200)
  assert.deepEqual(verbs(actions()), ['start', 'stop'])
  assert.equal(timerOf().active, false)
  // Another star, whose sitting started the timer; then Tidal's own timer replaced it there with no ping since.
  const prim = await api(blank, cookie, 'POST', '/topics', { subjectId, name: 'Prim', selection: null, points: [{ id: 'a', text: 'Grow a tree' }] })
  const next = await startSitting(cookie, prim.json.id)
  assert.equal((await ping(cookie, next.json.id)).json.tidal, 'counting')
  tidal.startTimer(user.id, subject.id, { detail: 'Paper' })
  assert.equal((await api(blank, cookie, 'DELETE', `/topics/${prim.json.id}`)).status, 200)
  assert.deepEqual(verbs(actions()), ['start', 'stop', 'start'])
  assert.deepEqual([timerOf().active, timerOf().source, timerOf().detail], [true, null, 'Paper'])
})

test('a subject deleted in Tidal keeps its stars, sits without the timer, and takes no new topics or sources', async t => {
  const { user, subject, subjectId, topicId, actions } = await readyToSit(t)
  tidal.deleteSubject(user.id, subject.id)
  // Signing in again reads Tidal at once.
  const again = await signInAs(blank, tidal, user.id)
  assert.equal((await api(blank, again, 'GET', '/sky')).json.subjects.find(s => s.id === subjectId).gone, true)
  const topic = await api(blank, again, 'POST', '/topics', { subjectId, name: 'Prim', selection: null, points: [{ id: 'a', text: 'Grow a tree' }] })
  assert.equal(topic.status, 409)
  assert.deepEqual(topic.json, { error: 'That subject was removed in Tidal.' })
  const source = await api(blank, again, 'POST', '/sources', { subjectId, kind: 'note', title: 'Prim', content: { blocks: [{ type: 'bullet', depth: 0, text: 'Grow a tree.' }] } })
  assert.equal(source.status, 409)
  assert.deepEqual(source.json, { error: 'That subject was removed in Tidal.' })
  const start = await startSitting(again, topicId)
  assert.equal(start.json.tidal, 'off')
  assert.deepEqual((await ping(again, start.json.id)).json, { ok: true, tidal: 'off' })
  assert.equal((await endSitting(again, start.json.id)).json.tidal, 'off')
  assert.deepEqual(actions(), [])
})

test("Tidal ending the grant as a sitting starts: the sitting is made, and the account is signed out", async t => {
  const { user, cookie, topicId } = await readyToSit(t)
  tidal.endGrants(user.id, 'revoked')
  const start = await startSitting(cookie, topicId)
  assert.equal(start.status, 201)
  assert.equal(start.json.tidal, 'pending')
  // The first activity waits for the start to settle (or is refused once it has signed the account out).
  await ping(cookie, start.json.id)
  assert.equal((await api(blank, cookie, 'GET', '/me')).json.account, null)
})

test('Tidal ending the grant during a sitting: the activity still answers, the finish is still saved and answered, and the account is signed out', async t => {
  const db = await blank.db()
  // During an activity.
  const a = await readyToSit(t)
  const first = await startSitting(a.cookie, a.topicId)
  assert.equal((await ping(a.cookie, first.json.id)).json.tidal, 'counting')
  assert.equal((await roundOn(a.cookie, first.json.id)).status, 201)
  await due(first.json.id)
  tidal.endGrants(a.user.id, 'revoked')
  const pinged = await ping(a.cookie, first.json.id)
  assert.equal(pinged.status, 200)
  assert.equal(pinged.json.ok, true)
  assert.equal((await api(blank, a.cookie, 'GET', '/me')).json.account, null)
  assert.equal(db.prepare('select count(*) as n from rounds where sitting_id = ?').get(first.json.id).n, 1, 'its round is kept')

  // During the finish: the stop is refused, and the finish is saved and answered all the same.
  const b = await readyToSit(t)
  const second = await startSitting(b.cookie, b.topicId)
  assert.equal((await ping(b.cookie, second.json.id)).json.tidal, 'counting')
  assert.equal((await roundOn(b.cookie, second.json.id)).status, 201)
  tidal.endGrants(b.user.id, 'revoked')
  const end = await endSitting(b.cookie, second.json.id, 240)
  assert.equal(end.status, 200)
  assert.equal(end.json.seconds, 240)
  assert.equal(end.json.after.stage, 'shining')
  assert.equal(end.json.tidal, 'counted')
  assert.ok(db.prepare('select ended from sittings where id = ?').get(second.json.id).ended)
  // Tidal's refusal comes back to the read behind the answer, which signs the account out.
  await until(async () => (await api(blank, b.cookie, 'GET', '/me')).json.account === null, 'the sign-out')
})

test('a sample account sits without ever calling Tidal', async t => {
  // The hourly list of deleted accounts may be asked for meanwhile; it is about no one account.
  const calls = () => tidal.seen.filter(r => r.path !== '/internal/deleted-accounts').length
  const before = calls()
  const cookie = await sampleSignIn(blank)
  const sky = (await api(blank, cookie, 'GET', '/sky')).json
  const topicId = sky.stars.find(s => s.name === 'Comets').id
  const start = await startSitting(cookie, topicId)
  assert.equal(start.status, 201)
  assert.equal(start.json.tidal, 'off')
  await due(start.json.id)
  assert.deepEqual((await ping(cookie, start.json.id)).json, { ok: true, tidal: 'off' })
  assert.equal((await endSitting(cookie, start.json.id)).json.tidal, 'off')
  await sleep(100)
  assert.equal(calls(), before)
})
