// The API against a real server process (in preview, so the sample sign-in is there) on a spare port, with a fresh data
// folder each run. The sample account has the sample sky; a second account signs in through the fake Tidal.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MOCKUP_STARS } from './testing/mockup-sky.mjs'
import { startFakeTidal } from './testing/fake-tidal.mjs'
import { startBlank, signInAs, cookiesSet, visitor } from './testing/rig.mjs'
import './testing/warnings.mjs'

process.env.TZ = 'Europe/London'

const HOUR = 3_600_000
let tidal
let blank
let BASE
let cookie = ''
let other = '' // a second account's session cookie
let sampleId // the sample account's number, which its files are named with
let healedSitting // the sitting that heals Bellman-Ford
let uploaded // a file the sample account uploaded
let sqlite // the server's database, opened alongside it to make old-style rows

async function call(method, path, body, headers = {}, as = cookie) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(as ? { Cookie: as } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const session = cookiesSet(res).blank_session
  if (session !== undefined && as === cookie) cookie = session ? `blank_session=${session}` : ''
  return { status: res.status, body: await res.json().catch(() => null) }
}
const asOther = (method, path, body) => call(method, path, body, {}, other)

before(async () => {
  tidal = await startFakeTidal()
  blank = await startBlank({ BLANK_PREVIEW: '1' }, { tidal })
  BASE = blank.base
  sqlite = await blank.db()
})

after(async () => {
  await blank?.stop()
  await tidal?.close()
})

test('everything but /api/me needs a sign-in', async () => {
  assert.equal((await call('GET', '/api/home')).status, 401)
  assert.equal((await call('GET', '/api/sky')).status, 401)
  assert.equal((await call('POST', '/api/topics/1/nova-seen', {})).status, 401)
  assert.equal((await call('GET', '/api/me')).body.account, null)
})

test('cross-site writes are refused', async () => {
  assert.equal((await call('POST', '/api/preview/sample', {}, { 'Sec-Fetch-Site': 'cross-site' })).status, 403)
  assert.equal((await call('POST', '/api/preview/sample', {}, { Origin: 'https://evil.test' })).status, 403)
  assert.equal(cookie, '')
})

test('the sample sign-in opens a new account seeded with the sample sky', async () => {
  assert.equal((await call('POST', '/api/preview/sample', {}, { 'cf-connecting-ip': visitor() })).status, 200)
  const me = (await call('GET', '/api/me')).body
  assert.equal(me.preview, true)
  sampleId = Number(me.account.id.replace(/^sample-/, ''))
  assert.ok(Number.isInteger(sampleId) && sampleId > 0)
  const home = await call('GET', '/api/home')
  assert.equal(home.status, 200)
  assert.deepEqual(home.body.subjects.map(s => s.code), ['CSC2031', 'CSC2032', 'CSC2035'])
  assert.equal(home.body.stars.length, 28)
})

const starNamed = (stars, name) => stars.find(s => s.name === name)

test('the sample home: every star at its mockup stage, the next exam, the figures and the unseen supernova', async () => {
  const now = Date.now()
  const { status, body: home } = await call('GET', '/api/home')
  assert.equal(status, 200)
  const codeOf = new Map(home.subjects.map(s => [s.id, s.code]))
  for (const want of MOCKUP_STARS) {
    const star = starNamed(home.stars, want.name)
    assert.ok(star, `${want.name} is missing`)
    assert.equal(star.star.stage, want.stage, `${want.name} is ${star.star.stage}, not ${want.stage}`)
    assert.equal(codeOf.get(star.subjectId), want.code)
    assert.equal(star.x, want.x)
    assert.equal(star.y, want.y)
    assert.ok(star.pointCount >= 4 && star.pointCount <= 8)
  }
  const bf = starNamed(home.stars, 'Bellman-Ford')
  assert.equal(bf.star.daysLeft, 2)
  assert.equal(bf.rounds, 6)
  assert.equal(starNamed(home.stars, 'Concurrency hazards').star.daysLeft, 4)
  const xss = starNamed(home.stars, 'Cross-site scripting')
  assert.ok(Math.abs(xss.star.novaAt - (now - 3 * HOUR)) < 5 * 60_000)
  assert.deepEqual(home.novaUnseen, [xss.id])

  assert.match(home.today, /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) \d{1,2} [A-Z][a-z]+$/)
  assert.equal(home.nextExam.days, 30)
  assert.equal(home.nextExam.kind, 'exam')
  assert.equal(codeOf.get(home.nextExam.subjectId), 'CSC2032')
  assert.equal(home.nextExam.durationMin, 120)
  assert.equal(home.week.inTidal, 'none', "a sample's sittings never count in Tidal")
  const csc2032 = home.subjects.find(s => s.code === 'CSC2032')
  assert.equal(csc2032.examDate, new Date(home.nextExam.at).toLocaleDateString('en-CA'))
  assert.equal(home.subjects.find(s => s.code === 'CSC2031').examDate, null) // coursework is not an exam
  assert.deepEqual(csc2032.sky, { cx: 470, cy: 560, r: 330 })
  assert.equal(csc2032.gone, false)

  assert.deepEqual([home.bright.bright, home.bright.total, home.bright.trouble, home.bright.lost, home.bright.notLit], [12, 28, 6, 3, 7])
  assert.equal(home.bright.first.name, 'Bellman-Ford')
  assert.equal(home.week.sittings, 5)
  assert.equal(home.week.seconds, 7800)
  assert.equal(home.week.subjects, 3)
  assert.equal(home.week.longest.seconds, 2880)
  assert.equal(home.healed.count, 3)
  assert.ok(!home.healed.names.includes('Bellman-Ford'))
  assert.ok(Array.isArray(home.suggestions))
})

test('the sky lists the subjects with their regions and every star', async () => {
  const { status, body } = await call('GET', '/api/sky')
  assert.equal(status, 200)
  assert.deepEqual(body.subjects.map(s => s.sky.r), [280, 330, 280])
  assert.equal(body.stars.length, 28)
  assert.equal(starNamed(body.stars, 'Requirements').star.stage, 'new')
})

test('a topic says how its star stands and how its life went', async () => {
  const bf = starNamed((await call('GET', '/api/sky')).body.stars, 'Bellman-Ford')
  const { status, body } = await call('GET', `/api/topics/${bf.id}`)
  assert.equal(status, 200)
  assert.equal(body.star.stage, 'dying')
  assert.equal(body.star.lastScore.got, 2)
  assert.equal(body.star.lastScore.total, 4)
  assert.ok(body.life.length >= 61)
  assert.ok(Math.abs(body.life[body.life.length - 1].at - Date.now()) < 60_000)
  assert.equal(body.topic.points.length, 4)
})

test('seeing a supernova clears it from the ones not yet seen', async () => {
  const xss = starNamed((await call('GET', '/api/sky')).body.stars, 'Cross-site scripting')
  const r = await call('POST', `/api/topics/${xss.id}/nova-seen`, {})
  assert.equal(r.status, 200)
  assert.deepEqual(r.body, { ok: true })
  assert.deepEqual((await call('GET', '/api/home')).body.novaUnseen, [])
})

test('a full sitting with every point got heals Bellman-Ford', async () => {
  const bf = starNamed((await call('GET', '/api/sky')).body.stars, 'Bellman-Ford')
  const points = (await call('GET', `/api/topics/${bf.id}`)).body.topic.points
  const sitting = await call('POST', '/api/sittings', { topicId: bf.id })
  assert.equal(sitting.status, 201)
  healedSitting = sitting.body.id
  const results = Object.fromEntries(points.map(p => [p.id, 1]))
  assert.equal((await call('POST', `/api/sittings/${sitting.body.id}/rounds`, { kind: 'full', mode: 'typed', attempt: 'x', results })).status, 201)
  const end = await call('POST', `/api/sittings/${sitting.body.id}/end`, { seconds: 660 })
  assert.equal(end.status, 200)
  assert.equal(end.body.before.stage, 'dying')
  assert.equal(end.body.after.stage, 'shining')
  assert.equal(end.body.healed, true)
  assert.equal(end.body.firstLight, false)
  assert.equal(end.body.seconds, 660)
  assert.deepEqual(end.body.rounds, [{ n: 1, kind: 'full', mode: 'typed', got: 4, total: 4 }])
  assert.equal(end.body.next.name, 'Concurrency hazards')
  assert.equal(end.body.next.star.stage, 'dying')
  const home = (await call('GET', '/api/home')).body
  assert.equal(starNamed(home.stars, 'Bellman-Ford').star.stage, 'shining')
  assert.equal(home.healed.count, 4)
  assert.equal(home.healed.last.name, 'Bellman-Ford')
  assert.equal(home.week.inTidal, 'none', 'a sitting a sample finishes is not counted in Tidal either')
})

test('finishing a sitting again changes nothing, and a finished sitting takes no more rounds', async () => {
  const bf = starNamed((await call('GET', '/api/sky')).body.stars, 'Bellman-Ford')
  const stored = sqlite.prepare('select ended, seconds from sittings where id = ?').get(healedSitting)
  const again = await call('POST', `/api/sittings/${healedSitting}/end`, { seconds: 0 })
  assert.equal(again.status, 200)
  assert.equal(again.body.before.stage, 'dying')
  assert.equal(again.body.after.stage, 'shining')
  assert.equal(again.body.healed, true)
  assert.equal(again.body.seconds, 660)
  assert.equal(again.body.after.lastTested, stored.ended)
  assert.equal(again.body.rounds.length, 1)
  const after = sqlite.prepare('select ended, seconds from sittings where id = ?').get(healedSitting)
  assert.equal(after.ended, stored.ended)
  assert.equal(after.seconds, 660)
  const topic = (await call('GET', `/api/topics/${bf.id}`)).body
  assert.equal(topic.star.lastTested, stored.ended)

  const results = Object.fromEntries(topic.topic.points.map(p => [p.id, 1]))
  const late = await call('POST', `/api/sittings/${healedSitting}/rounds`, { kind: 'full', mode: 'typed', results })
  assert.equal(late.status, 409)
  assert.equal(late.body.error, 'This sitting has already ended.')
  assert.equal(sqlite.prepare('select count(*) as n from rounds where sitting_id = ?').get(healedSitting).n, 1)
})

test('a first full sitting lights a new star; hint rounds alone change nothing', async () => {
  const req = starNamed((await call('GET', '/api/sky')).body.stars, 'Requirements')
  const points = (await call('GET', `/api/topics/${req.id}`)).body.topic.points
  const half = Object.fromEntries(points.map((p, i) => [p.id, i % 2]))
  let sitting = await call('POST', '/api/sittings', { topicId: req.id })
  await call('POST', `/api/sittings/${sitting.body.id}/rounds`, { kind: 'hints', mode: 'typed', results: half })
  let end = await call('POST', `/api/sittings/${sitting.body.id}/end`, { seconds: 120 })
  assert.equal(end.body.after.stage, 'new')
  assert.equal(end.body.firstLight, false)
  sitting = await call('POST', '/api/sittings', { topicId: req.id })
  await call('POST', `/api/sittings/${sitting.body.id}/rounds`, { kind: 'full', mode: 'paper', results: half })
  end = await call('POST', `/api/sittings/${sitting.body.id}/end`, { seconds: 300 })
  assert.equal(end.body.before.stage, 'new')
  assert.equal(end.body.after.stage, 'cooling')
  assert.equal(end.body.firstLight, true)
  assert.equal(end.body.healed, false)
})

test('a template becomes a topic, and rounds are checked and scored', async () => {
  const subjectId = (await call('GET', '/api/home')).body.subjects[0].id
  const src = await call('POST', '/api/sources', { subjectId, kind: 'template', title: 'Hashing', content: { prompts: [{ prompt: 'Properties', answer: 'Pre-image resistance.' }] } })
  assert.equal(src.status, 201)
  const points = [{ id: 'p0', text: 'Pre-image resistance.', heading: 'Properties' }, { id: 'p1', text: 'Collision resistance.', heading: 'Properties' }]
  const topic = await call('POST', '/api/topics', { subjectId, sourceId: src.body.id, name: 'Hashing', selection: null, points })
  assert.equal(topic.status, 201)
  // The new star is placed in its subject's region, clear of every other star.
  const sky = (await call('GET', '/api/sky')).body
  const star = sky.stars.find(s => s.id === topic.body.id)
  const region = sky.subjects.find(s => s.id === subjectId).sky
  assert.equal(star.star.stage, 'new')
  assert.ok(Math.hypot(star.x - region.cx, star.y - region.cy) <= region.r * 1.75)
  for (const s of sky.stars) if (s.id !== star.id) assert.ok(Math.hypot(s.x - star.x, s.y - star.y) >= 40)
  const sitting = await call('POST', '/api/sittings', { topicId: topic.body.id, target: 90 })

  // A full round must mark every point.
  let r = await call('POST', `/api/sittings/${sitting.body.id}/rounds`, { kind: 'full', mode: 'typed', attempt: 'x', results: { p0: 1 } })
  assert.equal(r.status, 400)
  r = await call('POST', `/api/sittings/${sitting.body.id}/rounds`, { kind: 'full', mode: 'typed', attempt: 'x', results: { p0: 1, p1: 0 } })
  assert.deepEqual(r.body, { n: 1, got: 1, total: 2 })
  // A missed round marks only the missed points; unknown ids and odd marks are ignored or treated as missed.
  r = await call('POST', `/api/sittings/${sitting.body.id}/rounds`, { kind: 'missed', mode: 'paper', results: { p1: 1, nope: 1 } })
  assert.deepEqual(r.body, { n: 2, got: 1, total: 1 })
  r = await call('POST', `/api/sittings/${sitting.body.id}/rounds`, { kind: 'hints', mode: 'typed', results: { p0: 1, p1: 0.7 } })
  assert.deepEqual(r.body, { n: 3, got: 1, total: 2 })
  await call('POST', `/api/sittings/${sitting.body.id}/end`, { seconds: 300 })

  const full = await call('GET', `/api/topics/${topic.body.id}`)
  assert.equal(full.body.topic.stats.latest, 0.5)
  assert.equal(full.body.topic.stats.best, 0.5)
  assert.equal(full.body.topic.sittings[0].seconds, 300)
  assert.deepEqual(full.body.topic.sittings[0].rounds.map(x => x.kind), ['full', 'missed', 'hints'])
})

test("a star's source must be one of its own subject's", async () => {
  const [mine, another] = (await call('GET', '/api/home')).body.subjects
  const source = await call('POST', '/api/sources', { subjectId: mine.id, kind: 'template', title: 'Elsewhere', content: { prompts: [{ prompt: 'P', answer: 'An answer.' }] } })
  assert.equal(source.status, 201)
  const star = subjectId => call('POST', '/api/topics', { subjectId, sourceId: source.body.id, name: 'Mixed', selection: null, points: [{ id: 'a', text: 'An answer.' }] })
  const wrong = await star(another.id)
  assert.equal(wrong.status, 409)
  assert.deepEqual(wrong.body, { error: 'That source belongs to another subject.' })
  assert.equal((await star(mine.id)).status, 201)
})

test('uploads take only PDFs and JPEGs, and files are private to their account', async () => {
  let r = await fetch(`${BASE}/api/uploads?kind=pdf`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'text/html' }, body: '<p>' })
  assert.equal(r.status, 415)
  r = await fetch(`${BASE}/api/uploads?kind=pdf`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/pdf' }, body: '%PDF-1.4 test' })
  assert.equal(r.status, 201)
  const { file } = await r.json()
  assert.match(file, new RegExp(`^${sampleId}-[a-f0-9]{24}\\.pdf$`))
  uploaded = file
  r = await fetch(`${BASE}/api/files/${file}`, { headers: { Cookie: cookie } })
  assert.equal(r.status, 200)
  assert.equal(await r.text(), '%PDF-1.4 test')
  r = await fetch(`${BASE}/api/files/${file.replace(/^\d+-/, `${sampleId + 1}-`)}`, { headers: { Cookie: cookie } })
  assert.equal(r.status, 404)
  r = await fetch(`${BASE}/api/files/..%2Fblank.db`, { headers: { Cookie: cookie } })
  assert.equal(r.status, 404)
})

test("a PDF source and a round's photo can name only the account's own uploads", async () => {
  const subjectId = (await call('GET', '/api/home')).body.subjects[0].id
  const r = await fetch(`${BASE}/api/uploads?kind=photo`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'image/jpeg' }, body: 'jpeg bytes' })
  assert.equal(r.status, 201)
  const photo = (await r.json()).file
  assert.match(photo, new RegExp(`^${sampleId}-[a-f0-9]{24}\\.jpg$`))
  const theirs = name => name.replace(/^\d+-/, `${sampleId + 1}-`)

  const source = file => call('POST', '/api/sources', { subjectId, kind: 'pdf', title: 'Slides', content: { file, slides: [] } })
  for (const file of [theirs(uploaded), 'lecture.pdf', `${sampleId}-lecture.pdf`, photo, `../${uploaded}`, uploaded.toUpperCase()]) {
    assert.equal((await source(file)).status, 400, file)
  }
  assert.equal((await source(uploaded)).status, 201)

  const req = starNamed((await call('GET', '/api/sky')).body.stars, 'Requirements')
  const points = (await call('GET', `/api/topics/${req.id}`)).body.topic.points
  const results = Object.fromEntries(points.map(p => [p.id, 1]))
  const sitting = (await call('POST', '/api/sittings', { topicId: req.id })).body.id
  const round = file => call('POST', `/api/sittings/${sitting}/rounds`, { kind: 'full', mode: 'paper', results, photo: file })
  for (const file of [theirs(photo), uploaded, 'page.jpg', `../${photo}`]) assert.equal((await round(file)).status, 400, file)
  assert.equal((await round(photo)).status, 201)
})

test('topics and subjects from before the sky get a place the first time they are read', async () => {
  const subjectId = Number(sqlite.prepare(`insert into subjects (account_id, code, name, colour) values (?, 'CSC2033', 'Team project', '#fbbf24')`).run(sampleId).lastInsertRowid)
  const topicId = Number(sqlite.prepare(`insert into topics (account_id, subject_id, source_kind, name, selection, points, created, updated)
    values (?, ?, 'keyfacts', 'Scrum', 'null', '[{"id":"a","text":"Sprints","heading":"","kind":"text"}]', 1, 1)`).run(sampleId, subjectId).lastInsertRowid)
  const sky = (await call('GET', '/api/sky')).body
  const subject = sky.subjects.find(s => s.id === subjectId)
  assert.deepEqual(subject.sky, { cx: 760, cy: 160, r: 170 })
  const star = sky.stars.find(s => s.id === topicId)
  assert.ok(Number.isFinite(star.x) && Number.isFinite(star.y))
  // Positions never move once given.
  const again = (await call('GET', '/api/sky')).body.stars.find(s => s.id === topicId)
  assert.deepEqual([again.x, again.y], [star.x, star.y])
})

test("a topic whose subject is missing does not break the account's reads", async () => {
  sqlite.exec('pragma foreign_keys = off')
  const id = Number(sqlite.prepare(`insert into topics (account_id, subject_id, source_kind, name, selection, points, created, updated)
    values (?, 999999, 'keyfacts', 'Orphan', 'null', '[{"id":"a","text":"x","heading":"","kind":"text"}]', 1, 1)`).run(sampleId).lastInsertRowid)
  sqlite.exec('pragma foreign_keys = on')
  try {
    for (const path of ['/api/home', '/api/sky', `/api/topics/${id}`]) assert.equal((await call('GET', path)).status, 200, path)
    const sky = (await call('GET', '/api/sky')).body
    assert.ok(!sky.stars.some(s => s.id === id))
    assert.ok(sky.stars.length >= 28)
  } finally {
    sqlite.prepare('delete from topics where id = ?').run(id)
  }
})

test('another account can neither read nor change your stars, and its own empty sky reads as nothing yet', async () => {
  other = await signInAs(blank, tidal, tidal.addAccount({ username: 'other' }).id)

  const mine = (await call('GET', '/api/sky')).body.stars
  const bf = starNamed(mine, 'Bellman-Ford')
  const xss = starNamed(mine, 'Cross-site scripting')
  const open = await call('POST', '/api/sittings', { topicId: bf.id })
  assert.equal(open.status, 201)

  assert.equal((await asOther('GET', `/api/topics/${bf.id}`)).status, 404)
  assert.equal((await asOther('POST', '/api/sittings', { topicId: bf.id })).status, 404)
  assert.equal((await asOther('POST', `/api/sittings/${open.body.id}/rounds`, { kind: 'full', mode: 'typed', results: { b1: 1 } })).status, 404)
  assert.equal((await asOther('POST', `/api/sittings/${open.body.id}/end`, { seconds: 1 })).status, 404)
  assert.equal((await asOther('POST', `/api/topics/${xss.id}/nova-seen`, {})).status, 404)
  assert.equal((await asOther('GET', `/api/files/${uploaded}`)).status, 404)
  assert.equal((await call('GET', '/api/topics/999999')).status, 404)
  assert.equal(sqlite.prepare('select ended from sittings where id = ?').get(open.body.id).ended, null)

  const home = (await asOther('GET', '/api/home')).body
  assert.equal(home.subjects.length, 0)
  assert.equal(home.stars.length, 0)
  assert.equal(home.nextExam, null)
  assert.equal(home.bright.total, 0)
  assert.equal(home.bright.first, null)
  assert.equal(home.week.sittings, 0)
  assert.equal(home.week.longest, null)
  assert.equal(home.healed.count, 0)
  assert.equal(home.healed.last, null)
  assert.equal(home.healed.biggest, null)
  assert.deepEqual(home.novaUnseen, [])
  assert.deepEqual(home.suggestions, [])
  assert.equal((await asOther('GET', '/api/sky')).body.stars.length, 0)
})

test('signing out ends the session', async () => {
  const before = cookie
  assert.equal((await call('POST', '/api/logout', {})).status, 200)
  assert.equal(cookie, '')
  assert.equal((await call('GET', '/api/home', undefined, {}, before)).status, 401)
  assert.equal((await asOther('GET', '/api/home')).status, 200, "the other account's session is its own")
})
