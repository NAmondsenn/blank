// Adding a subject in New topic (POST /api/subjects), on the real server with the fake Tidal. A Tidal account's subject is
// made in Tidal (POST /internal/subjects/blank, its ruling T8) and kept in Blank's copy at once, split as a read splits it;
// a sample's is made in Blank only. A name the same as a subject's gives that subject back.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeTidal } from './testing/fake-tidal.mjs'
import { ADMIN_ID, startBlank, signInAs, sampleSignIn, api } from './testing/rig.mjs'
import './testing/warnings.mjs'

process.env.TZ = 'Europe/London'

const UNREACHABLE = "Tidal can't be reached right now, so the subject wasn't added. Try again in a minute."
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

const add = (cookie, name) => api(blank, cookie, 'POST', '/subjects', { name })
const subjectCalls = accountId => tidal.seen.filter(r => r.path === '/internal/subjects/blank' && (accountId === undefined || r.accountId === accountId))
/** A Tidal account with one subject, signed in, its subjects read. */
async function tidalAccount(t) {
  t.after(() => Object.assign(tidal, { fail: null, delay: 0 }))
  const user = tidal.addAccount()
  const security = tidal.addSubject(user.id, { name: 'CSC2031 Security Programming', color: '#56e896' })
  const cookie = await signInAs(blank, tidal, user.id)
  assert.equal((await api(blank, cookie, 'GET', '/sources')).json.subjects.length, 1)
  return { user, security, cookie }
}

test('a Tidal account: the subject is made in Tidal, kept in Blank at once split into code and name, and still there after the next read', async t => {
  const { user, cookie } = await tidalAccount(t)
  const res = await add(cookie, '  CSC2040   Data Science ')
  assert.equal(res.status, 200)
  assert.deepEqual(Object.keys(res.json), ['subject'])
  const inTidal = tidal.studyOf(user.id).subjects.find(s => s.name === 'CSC2040 Data Science')
  assert.ok(inTidal, 'made in Tidal')
  assert.deepEqual(subjectCalls(user.id).map(r => r.body), [{ name: 'CSC2040 Data Science' }])
  const subject = res.json.subject
  assert.deepEqual([subject.code, subject.name, subject.colour, subject.gone], ['CSC2040', 'Data Science', inTidal.color, false])
  assert.ok(subject.sky.r > 0, 'it has its region of the sky')
  const db = await blank.db()
  assert.equal(db.prepare('select tidal_id from subjects where id = ?').get(subject.id).tidal_id, inTidal.id)
  // It shows at once, without another read, and the next read keeps it.
  const reads = tidal.calls('/internal/study/blank')
  const listed = (await api(blank, cookie, 'GET', '/sources')).json.subjects
  assert.deepEqual(listed.map(s => s.code), ['CSC2031', 'CSC2040'])
  assert.equal(tidal.calls('/internal/study/blank'), reads)
  const again = await signInAs(blank, tidal, user.id) // a new sign-in makes a read due at once
  const read = (await api(blank, again, 'GET', '/sources')).json.subjects
  assert.equal(tidal.calls('/internal/study/blank'), reads + 1)
  assert.deepEqual(read.map(s => [s.id, s.code, s.gone]), [[listed[0].id, 'CSC2031', false], [subject.id, 'CSC2040', false]])
  // And a topic can be made in it.
  const topic = await api(blank, cookie, 'POST', '/topics', { subjectId: subject.id, name: 'Regression', selection: null, points: [{ id: 'a', text: 'Fit a line' }] })
  assert.equal(topic.status, 201)
})

test('a Tidal account: a name the same as a subject it has, in any case and spacing, gives that subject back; there are never two', async t => {
  const { user, security, cookie } = await tidalAccount(t)
  const before = (await api(blank, cookie, 'GET', '/sources')).json.subjects[0]
  const res = await add(cookie, 'csc2031  SECURITY programming')
  assert.equal(res.status, 200)
  assert.equal(res.json.subject.id, before.id)
  assert.deepEqual([res.json.subject.code, res.json.subject.name], ['CSC2031', 'Security Programming'])
  assert.deepEqual(tidal.studyOf(user.id).subjects.map(s => s.id), [security.id], 'none made in Tidal')
  const db = await blank.db()
  const accountId = db.prepare('select account_id from subjects where id = ?').get(before.id).account_id
  assert.equal(db.prepare('select count(*) as n from subjects where account_id = ?').get(accountId).n, 1)
})

test('a sample: the subject is made in Blank only, in a colour of the seed palette, and a sample keeps to 12 subjects', async () => {
  const before = subjectCalls().length
  const cookie = await sampleSignIn(blank)
  const sky = (await api(blank, cookie, 'GET', '/sources')).json.subjects
  assert.equal(sky.length, 3)
  const res = await add(cookie, 'Philosophy of mind')
  assert.equal(res.status, 200)
  const made = res.json.subject
  assert.deepEqual([made.code, made.name, made.gone], ['Philosophy of mind', '', false])
  assert.match(made.colour, /^#[0-9a-f]{6}$/)
  assert.ok(!sky.some(s => s.colour === made.colour), 'a colour no subject of the sample has')
  // The same name gives it back, as Tidal compares names.
  assert.equal((await add(cookie, 'PHILOSOPHY  of Mind')).json.subject.id, made.id)
  assert.equal((await add(cookie, 'csc2032 algorithm design and analysis')).json.subject.id, sky.find(s => s.code === 'CSC2032').id)
  const colours = new Set([...sky, made].map(s => s.colour))
  for (let i = 5; i <= 12; i++) {
    const next = await add(cookie, `Subject ${i}`)
    assert.equal(next.status, 200, `subject ${i}`)
    colours.add(next.json.subject.colour)
  }
  assert.equal(colours.size, 12, 'each of the 12 its own colour')
  const full = await add(cookie, 'One more')
  assert.equal(full.status, 409)
  assert.deepEqual(full.json, { error: 'The sample can have up to 12 subjects.' })
  assert.equal((await add(cookie, 'subject 7')).status, 200, 'a name it has is still given back')
  assert.equal((await api(blank, cookie, 'GET', '/sources')).json.subjects.length, 12)
  assert.equal(subjectCalls().length, before, 'Tidal is never asked')
})

test('a name that is empty or over 80 characters is refused with a sentence, and nothing is made', async t => {
  const { user, cookie } = await tidalAccount(t)
  for (const name of ['', '   ', undefined, 7]) {
    const res = await add(cookie, name)
    assert.equal(res.status, 400, String(name)); assert.deepEqual(res.json, { error: 'Give the subject a name.' })
  }
  const long = await add(cookie, 'x'.repeat(81))
  assert.equal(long.status, 400); assert.deepEqual(long.json, { error: "A subject's name can be up to 80 characters." })
  assert.equal((await add(cookie, `  ${'y'.repeat(80)}  `)).status, 200, 'spaces round it are not counted')
  assert.equal(tidal.studyOf(user.id).subjects.length, 2)
})

test("Tidal unreachable, failing or full: the subject isn't added, and each says so in a sentence", async t => {
  const { user, cookie } = await tidalAccount(t)
  tidal.fail = 'network'
  const down = await add(cookie, 'CSC2040 Data Science')
  assert.equal(down.status, 503); assert.deepEqual(down.json, { error: UNREACHABLE })
  tidal.fail = 500
  const failing = await add(cookie, 'CSC2040 Data Science')
  assert.equal(failing.status, 502); assert.deepEqual(failing.json, { error: "Tidal couldn't add the subject just now. Try again in a minute." })
  tidal.fail = null
  assert.equal((await api(blank, cookie, 'GET', '/sources')).json.subjects.length, 1, 'nothing added in Blank')
  const subjects = tidal.studyOf(user.id).subjects
  for (let i = 0; subjects.length < 200; i++) tidal.addSubject(user.id, { name: `S${i}` })
  const full = await add(cookie, 'One more')
  assert.equal(full.status, 409)
  assert.deepEqual(full.json, { error: 'You have the most subjects Tidal can hold. Delete one in Tidal to add another.' })
})

test('Tidal ending the grant as the subject is added signs the account out', async t => {
  const { user, cookie } = await tidalAccount(t)
  tidal.endGrants(user.id, 'revoked')
  const res = await add(cookie, 'CSC2040 Data Science')
  assert.equal(res.status, 401)
  assert.equal((await api(blank, cookie, 'GET', '/me')).json.account, null)
})

test('a signed-out request, or one from another site, is refused', async () => {
  const before = subjectCalls().length
  const out = await add(null, 'CSC2040 Data Science')
  assert.equal(out.status, 401); assert.deepEqual(out.json, { error: 'Sign in first.' })
  const cookie = await sampleSignIn(blank)
  assert.equal((await api(blank, cookie, 'POST', '/subjects', { name: 'Elsewhere' }, { Origin: 'https://evil.test' })).status, 403)
  assert.ok(!(await api(blank, cookie, 'GET', '/sources')).json.subjects.some(s => s.code === 'Elsewhere'))
  assert.equal(subjectCalls().length, before)
})

test("one account can't add to another's: the subject is made with its own grant, in its own Tidal and its own copy", async t => {
  const a = await tidalAccount(t)
  const b = await tidalAccount(t)
  const db = await blank.db()
  const bId = db.prepare('select id from accounts where tidal_id = ?').get(b.user.id).id
  const res = await api(blank, a.cookie, 'POST', '/subjects', { name: 'CSC2040 Data Science', accountId: bId, account: b.user.id })
  assert.equal(res.status, 200)
  assert.ok(tidal.studyOf(a.user.id).subjects.some(s => s.name === 'CSC2040 Data Science'))
  assert.ok(!tidal.studyOf(b.user.id).subjects.some(s => s.name === 'CSC2040 Data Science'), "not in the other's Tidal")
  assert.deepEqual(subjectCalls(b.user.id), [], "the other's grant is never used")
  assert.equal(db.prepare('select count(*) as n from subjects where account_id = ?').get(bId).n, 1, "not in the other's copy")
  assert.deepEqual((await api(blank, b.cookie, 'GET', '/sources')).json.subjects.map(s => s.code), ['CSC2031'])
  // The sample's add is its own too.
  const sample = await sampleSignIn(blank)
  const mine = await add(sample, 'CSC2040 Data Science')
  assert.notEqual(mine.json.subject.id, res.json.subject.id)
  assert.deepEqual((await api(blank, a.cookie, 'GET', '/sources')).json.subjects.map(s => s.code), ['CSC2031', 'CSC2040'])
})
