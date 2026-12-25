// The API against a real server process (in preview, so the sample sign-in is there) on a spare port, with a fresh data
// folder each run. The sample account has the sample sky; a second account signs in through the fake Tidal.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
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
let healedSitting // the sitting that heals D-Day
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
  assert.deepEqual(home.body.subjects.map(s => s.code), ['Artificial Intelligence', 'The Solar System', 'World War II'])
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
  const bf = starNamed(home.stars, 'D-Day')
  assert.equal(bf.star.daysLeft, 2)
  assert.equal(bf.rounds, 6)
  assert.equal(starNamed(home.stars, 'Black holes').star.daysLeft, 4)
  const xss = starNamed(home.stars, 'Neural networks')
  assert.ok(Math.abs(xss.star.novaAt - (now - 3 * HOUR)) < 5 * 60_000)
  assert.deepEqual(home.novaUnseen, [xss.id])

  assert.match(home.today, /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) \d{1,2} [A-Z][a-z]+$/)
  assert.equal(home.nextExam.days, 30)
  assert.equal(home.nextExam.kind, 'exam')
  assert.equal(codeOf.get(home.nextExam.subjectId), 'World War II')
  assert.equal(home.nextExam.durationMin, 90)
  assert.equal(home.week.inTidal, null, 'a sample is never linked to Tidal, so its week says nothing about Tidal')
  const wwii = home.subjects.find(s => s.code === 'World War II')
  assert.equal(wwii.examDate, new Date(home.nextExam.at).toLocaleDateString('en-CA'))
  assert.equal(wwii.examAt, home.nextExam.at)
  const ai = home.subjects.find(s => s.code === 'Artificial Intelligence')
  assert.deepEqual([ai.examDate, ai.examAt], [null, null]) // coursework is not an exam
  assert.deepEqual(wwii.sky, { cx: 470, cy: 560, r: 330 })
  assert.equal(wwii.gone, false)

  assert.deepEqual([home.bright.bright, home.bright.total, home.bright.trouble, home.bright.lost, home.bright.notLit], [12, 28, 6, 3, 7])
  assert.equal(home.bright.first.name, 'D-Day')
  assert.equal(home.week.sittings, 5)
  assert.equal(home.week.seconds, 7800)
  assert.equal(home.week.subjects, 3)
  assert.equal(home.week.longest.seconds, 2880)
  assert.equal(home.healed.count, 3)
  assert.ok(!home.healed.names.includes('D-Day'))
})

test('the sky lists the subjects with their regions and every star', async () => {
  const { status, body } = await call('GET', '/api/sky')
  assert.equal(status, 200)
  assert.deepEqual(body.subjects.map(s => s.sky.r), [280, 280, 330])
  assert.equal(body.stars.length, 28)
  assert.equal(starNamed(body.stars, 'Comets').star.stage, 'new')
})

test('a topic says how its star stands and how its life went', async () => {
  const bf = starNamed((await call('GET', '/api/sky')).body.stars, 'D-Day')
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
  const xss = starNamed((await call('GET', '/api/sky')).body.stars, 'Neural networks')
  const r = await call('POST', `/api/topics/${xss.id}/nova-seen`, {})
  assert.equal(r.status, 200)
  assert.deepEqual(r.body, { ok: true })
  assert.deepEqual((await call('GET', '/api/home')).body.novaUnseen, [])
})

test('a full sitting with every point got heals D-Day', async () => {
  const bf = starNamed((await call('GET', '/api/sky')).body.stars, 'D-Day')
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
  assert.equal(end.body.next.name, 'Black holes')
  assert.equal(end.body.next.star.stage, 'dying')
  assert.equal(end.body.nextExam, null, 'its exam is a month away: the most urgent star is next')
  const home = (await call('GET', '/api/home')).body
  assert.equal(starNamed(home.stars, 'D-Day').star.stage, 'shining')
  assert.equal(home.healed.count, 4)
  assert.equal(home.healed.last.name, 'D-Day')
  assert.equal(home.week.inTidal, null, 'nor once a sample has finished a sitting')
})

test('a round sent again with its number, its first answer lost, is answered as the first and kept once', async () => {
  const star = starNamed((await call('GET', '/api/sky')).body.stars, 'Black holes')
  const points = (await call('GET', `/api/topics/${star.id}`)).body.topic.points
  const sitting = (await call('POST', '/api/sittings', { topicId: star.id })).body.id
  const results = Object.fromEntries(points.map((p, i) => [p.id, i ? 1 : 0]))
  const round = (n, extra = {}) => call('POST', `/api/sittings/${sitting}/rounds`, { kind: 'full', mode: 'typed', attempt: 'What I wrote', results, n, ...extra })
  const kept = () => sqlite.prepare('select n from rounds where sitting_id = ? order by n').all(sitting).map(r => r.n)
  const first = await round(1)
  assert.deepEqual([first.status, first.body], [201, { n: 1, got: points.length - 1, total: points.length }])
  assert.deepEqual((await round(1)).body, first.body)
  assert.deepEqual(kept(), [1])
  // Another round under a number taken meanwhile (the sitting open on two devices) is a round of its own.
  assert.equal((await round(1, { attempt: 'Something else' })).body.n, 2)
  assert.equal((await round(3)).body.n, 3, 'the same words again, as the next round')
  assert.deepEqual(kept(), [1, 2, 3])
  assert.equal((await round('1')).status, 400)
  // Even once the sitting has ended.
  assert.equal((await call('POST', `/api/sittings/${sitting}/end`, { seconds: 60 })).status, 200)
  assert.deepEqual([(await round(3)).status, (await round(4)).status], [201, 409])
  assert.deepEqual(kept(), [1, 2, 3])
  sqlite.prepare('delete from sittings where id = ?').run(sitting)
})

test('a star lasts longer only when its first round was from memory: one read first keeps the days it had', async () => {
  const star = starNamed((await call('GET', '/api/sky')).body.stars, 'Black holes')
  const { topic, star: { lifeDays } } = (await call('GET', `/api/topics/${star.id}`)).body
  const results = Object.fromEntries(topic.points.map(p => [p.id, 1]))
  /** A sitting of one round, all of it got: the days the star then lasts, and whether that round was from memory. */
  const sit = async extra => {
    const id = (await call('POST', '/api/sittings', { topicId: star.id })).body.id
    assert.equal((await call('POST', `/api/sittings/${id}/rounds`, { kind: 'full', mode: 'typed', attempt: 'x', results, ...extra })).status, 201)
    const after = (await call('POST', `/api/sittings/${id}/end`, { seconds: 60 })).body.after
    const kept = (await call('GET', `/api/topics/${star.id}`)).body.topic.sittings.find(s => s.id === id)
    sqlite.prepare('delete from sittings where id = ?').run(id)
    return { stage: after.stage, longer: after.lifeDays > lifeDays, same: after.lifeDays === lifeDays, memory: kept.memory }
  }
  assert.deepEqual(await sit({ looked: true }), { stage: 'shining', longer: false, same: true, memory: false })
  assert.deepEqual(await sit({ looked: false }), { stage: 'shining', longer: true, same: false, memory: true })
  assert.deepEqual(await sit({}), { stage: 'shining', longer: true, same: false, memory: true })
  const open = (await call('POST', '/api/sittings', { topicId: star.id })).body.id
  for (const looked of [1, 'yes', null]) {
    const r = await call('POST', `/api/sittings/${open}/rounds`, { kind: 'full', mode: 'typed', results, looked })
    assert.deepEqual([r.status, r.body.error], [400, 'Expected looked to be true or false.'], String(looked))
  }
  sqlite.prepare('delete from sittings where id = ?').run(open)
})

test('finishing a sitting again changes nothing, and a finished sitting takes no more rounds', async () => {
  const bf = starNamed((await call('GET', '/api/sky')).body.stars, 'D-Day')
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
  const req = starNamed((await call('GET', '/api/sky')).body.stars, 'Comets')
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
  assert.equal(end.body.after.stage, 'giant') // half exactly is on the 50% edge, which belongs to the band below
  assert.equal(end.body.firstLight, true)
  assert.equal(end.body.healed, false)
})

test("in the two weeks before an exam a finished sitting offers its subject's stars next, and says which exam", async () => {
  const stars = (await call('GET', '/api/sky')).body.stars
  const exam = sqlite.prepare("select id, at from exams where account_id = ? and name = 'World War II written exam'").get(sampleId)
  /** What finishing a sitting on a star offers next, with the exam that many days away. A round with hints changes no star. */
  const after = async (name, days) => {
    const today = new Date()
    sqlite.prepare('update exams set at = ? where id = ?').run(new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, 9, 30).getTime(), exam.id)
    const { id } = starNamed(stars, name)
    const points = (await call('GET', `/api/topics/${id}`)).body.topic.points
    const sitting = (await call('POST', '/api/sittings', { topicId: id })).body.id
    await call('POST', `/api/sittings/${sitting}/rounds`, { kind: 'hints', mode: 'typed', results: Object.fromEntries(points.map(p => [p.id, 1])) })
    const { next, nextExam } = (await call('POST', `/api/sittings/${sitting}/end`, { seconds: 60 })).body
    sqlite.prepare('delete from sittings where id = ?').run(sitting)
    return [next.name, nextExam]
  }
  assert.deepEqual(await after('The Sun', 15), ['Black holes', null])
  assert.deepEqual(await after('The Sun', 14), ['Appeasement', { code: 'World War II', days: 14 }])
  assert.deepEqual(await after('Appeasement', 1), ['The home front', { code: 'World War II', days: 1 }], 'never the star just tested')
  sqlite.prepare('update exams set at = ? where id = ?').run(exam.at, exam.id)
})

test('a note becomes a topic, and rounds are checked and scored', async () => {
  const subjectId = (await call('GET', '/api/home')).body.subjects[0].id
  const src = await call('POST', '/api/sources', { subjectId, kind: 'note', title: 'Hashing', content: { blocks: [{ type: 'bullet', depth: 0, text: 'Pre-image resistance.' }] } })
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
  const [kept] = full.body.topic.sittings
  assert.deepEqual([kept.cold, kept.memory, kept.best, kept.seconds], [0.5, true, 0.5, 300])
  assert.ok(Date.now() - full.body.topic.lastTested < 60_000)
  assert.deepEqual(full.body.topic.sittings[0].rounds.map(x => x.kind), ['full', 'missed', 'hints'])
})

test('a note written in Blank is kept under its subject, line for line, and becomes a topic like any note', async () => {
  const subjectId = (await call('GET', '/api/home')).body.subjects[0].id
  const blocks = [
    { type: 'heading', level: 1, text: 'Stored XSS' },
    { type: 'bullet', depth: 0, text: 'The script is saved on the server.' },
    // Anything but a line's own words, level or depth is not kept.
    { type: 'bullet', depth: 0, text: 'It runs for every visitor.', onclick: 'alert(1)' },
  ]
  const note = await call('POST', '/api/sources', { subjectId, kind: 'note', title: 'Cross-site scripting', content: { blocks, extra: 1 } })
  assert.equal(note.status, 201)
  assert.deepEqual([note.body.kind, note.body.subjectId, note.body.title, note.body.meta], ['note', subjectId, 'Cross-site scripting', { blocks: 3 }])
  assert.deepEqual(note.body.content, { blocks: [blocks[0], blocks[1], { type: 'bullet', depth: 0, text: 'It runs for every visitor.' }] })
  const listed = (await call('GET', '/api/sources')).body.sources.find(s => s.id === note.body.id)
  assert.deepEqual([listed.kind, listed.subjectId, listed.meta], ['note', subjectId, { blocks: 3 }])
  const points = [{ id: 'b1', text: 'The script is saved on the server.', heading: 'Stored XSS' }, { id: 'b2', text: 'It runs for every visitor.', heading: 'Stored XSS' }]
  const topic = await call('POST', '/api/topics', { subjectId, sourceId: note.body.id, name: 'Cross-site scripting', selection: { note: note.body.id, headings: null }, points })
  assert.equal(topic.status, 201)
  const full = (await call('GET', `/api/topics/${topic.body.id}`)).body
  assert.equal(full.topic.sourceKind, 'note')
  assert.deepEqual(full.source.content.blocks.map(b => b.text), ['Stored XSS', 'The script is saved on the server.', 'It runs for every visitor.'])
  assert.equal((await call('DELETE', `/api/topics/${topic.body.id}`)).status, 200)
  assert.equal((await call('DELETE', `/api/sources/${note.body.id}`)).status, 200)
})

test('a note keeps to its caps, 2,000 lines of up to 4,000 characters and no picture from elsewhere, each refusal a sentence', async () => {
  const subjectId = (await call('GET', '/api/home')).body.subjects[0].id
  const post = blocks => call('POST', '/api/sources', { subjectId, kind: 'note', title: 'Capped', content: { blocks } })
  const line = text => ({ type: 'bullet', depth: 0, text })
  assert.deepEqual(await post(Array.from({ length: 2001 }, () => line('A point'))), { status: 400, body: { error: 'A note can hold up to 2,000 lines.' } })
  assert.deepEqual(await post([line('x'.repeat(4001))]), { status: 400, body: { error: 'A line in a note can be up to 4,000 characters.' } })
  for (const block of [{ type: 'image', src: '/files/x.jpg' }, { type: 'text', text: 'A' }, { type: 'bullet', text: 7 }, { type: 'heading' }]) {
    assert.deepEqual(await post([block]), { status: 400, body: { error: 'That note could not be read.' } }, JSON.stringify(block))
  }
  const most = await post([...Array.from({ length: 1999 }, () => line('A point')), line('x'.repeat(4000))])
  assert.equal(most.status, 201)
  assert.equal(most.body.meta.blocks, 2000)
  assert.equal((await call('DELETE', `/api/sources/${most.body.id}`)).status, 200)
})

test('a note becomes several topics at once, each made from its own part of the note, with its star', async () => {
  const subjectId = (await call('GET', '/api/home')).body.subjects[0].id
  const blocks = ['Stacks', 'Queues', 'Heaps'].flatMap(text => [{ type: 'heading', level: 2, text }, { type: 'bullet', depth: 0, text: `About ${text}.` }])
  const note = (await call('POST', '/api/sources', { subjectId, kind: 'note', title: 'Structures', content: { blocks } })).body
  const before = (await call('GET', '/api/sky')).body.stars.length
  const topics = ['Stacks', 'Queues', 'Heaps'].map((name, i) => ({
    name, selection: { note: note.id, sections: [name] }, points: [{ id: `b${2 * i + 1}`, text: `About ${name}.`, heading: name }],
  }))
  const made = await call('POST', `/api/sources/${note.id}/topics`, { topics })
  assert.equal(made.status, 201)
  assert.deepEqual(made.body.topics.map(t => [t.name, t.subjectId, t.sourceId, t.sourceKind, t.selection, t.pointCount, t.lastTested]),
    topics.map(t => [t.name, subjectId, note.id, 'note', t.selection, 1, null]), 'in the order sent')
  const { topic, source } = (await call('GET', `/api/topics/${made.body.topics[1].id}`)).body
  assert.deepEqual([topic.points.map(p => p.text), source.title], [['About Queues.'], 'Structures'])
  const { stars } = (await call('GET', '/api/sky')).body
  assert.equal(stars.length, before + 3)
  const fresh = made.body.topics.map(t => stars.find(s => s.id === t.id))
  for (const star of fresh) {
    assert.equal(star.star.stage, 'new')
    for (const s of stars) if (s.id !== star.id) assert.ok(Math.hypot(s.x - star.x, s.y - star.y) >= 40, `${s.name} and ${star.name}`)
  }
  // New topic knows the names a subject has, to leave out a heading that is a topic already.
  const names = (await call('GET', '/api/sources')).body.topics.filter(t => t.subjectId === subjectId).map(t => t.name)
  for (const { name } of topics) assert.ok(names.includes(name), name)
  for (const { id } of made.body.topics) await call('DELETE', `/api/topics/${id}`)
  assert.equal((await call('DELETE', `/api/sources/${note.id}`)).status, 200)
})

test('several topics are all added or none is, each refusal a sentence', async () => {
  const subjectId = (await call('GET', '/api/home')).body.subjects[0].id
  const note = (await call('POST', '/api/sources', { subjectId, kind: 'note', title: 'All or none', content: { blocks: [{ type: 'bullet', depth: 0, text: 'A' }] } })).body
  const count = () => sqlite.prepare('select count(*) as n from topics').get().n
  const before = count()
  const good = { name: 'Good', selection: null, points: [{ id: 'a', text: 'A' }] }
  const send = topics => call('POST', `/api/sources/${note.id}/topics`, { topics })
  for (const [topics, status, error] of [
    [undefined, 400, 'There are no topics to add.'],
    [[], 400, 'There are no topics to add.'],
    [Array.from({ length: 101 }, () => good), 400, 'You can add up to 100 topics at once.'],
    [[good, null], 400, 'A topic could not be read.'],
    [[good, { ...good, name: ' ' }], 400, 'Text is missing or too long.'],
    [[good, { ...good, points: [] }], 400, 'A topic needs at least one point.'],
    [[good, { ...good, points: [null] }], 400, 'A point could not be read.'],
  ]) assert.deepEqual(await send(topics), { status, body: { error } })
  assert.equal(count(), before)
  sqlite.prepare('update subjects set gone = 1 where id = ?').run(subjectId)
  assert.deepEqual(await send([good]), { status: 409, body: { error: 'That subject was removed in Tidal.' } })
  sqlite.prepare('update subjects set gone = 0 where id = ?').run(subjectId)
  sqlite.prepare('update sources set retired = 1 where id = ?').run(note.id)
  assert.equal((await send([good])).status, 404, 'an old copy kept for its topics takes no more')
  sqlite.prepare('update sources set retired = 0 where id = ?').run(note.id)
  assert.equal(count(), before)
  assert.equal((await call('DELETE', `/api/sources/${note.id}`)).status, 200)
})

test("a star's source must be one of its own subject's", async () => {
  const [mine, another] = (await call('GET', '/api/home')).body.subjects
  const source = await call('POST', '/api/sources', { subjectId: mine.id, kind: 'note', title: 'Elsewhere', content: { blocks: [{ type: 'bullet', depth: 0, text: 'An answer.' }] } })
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
  const r = await fetch(`${BASE}/api/uploads?kind=photo`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'image/jpeg' }, body: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jpeg bytes')]) })
  assert.equal(r.status, 201)
  const photo = (await r.json()).file
  assert.match(photo, new RegExp(`^${sampleId}-[a-f0-9]{24}\\.jpg$`))
  const theirs = name => name.replace(/^\d+-/, `${sampleId + 1}-`)

  const source = file => call('POST', '/api/sources', { subjectId, kind: 'pdf', title: 'Slides', content: { file, slides: [] } })
  for (const file of [theirs(uploaded), 'lecture.pdf', `${sampleId}-lecture.pdf`, photo, `../${uploaded}`, uploaded.toUpperCase()]) {
    assert.equal((await source(file)).status, 400, file)
  }
  assert.equal((await source(uploaded)).status, 201)

  const req = starNamed((await call('GET', '/api/sky')).body.stars, 'Comets')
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
  // The sample holds slots 0 to 2, so the new subject takes slot 3, on the grid past the sample's plane.
  assert.deepEqual(subject.sky, { cx: 2000, cy: 1700, r: 450 })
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
  const bf = starNamed(mine, 'D-Day')
  const xss = starNamed(mine, 'Neural networks')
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
  assert.equal((await asOther('GET', '/api/sky')).body.stars.length, 0)
  assert.deepEqual((await asOther('GET', '/api/sources')).body, { sources: [], subjects: [], topics: [] })
})

const subjectOf = async () => (await call('GET', '/api/home')).body.subjects[0].id
const otherId = () => sqlite.prepare(`select id from accounts where username = 'other'`).get().id

test("another account can't reach your sources, key facts, cards, stars or sittings by their numbers", async () => {
  const subjectId = await subjectOf()
  const note = (await call('GET', '/api/sources')).body.sources.find(s => s.kind === 'note')
  const star = starNamed((await call('GET', '/api/sky')).body.stars, 'Comets')
  const sitting = (await call('POST', '/api/sittings', { topicId: star.id })).body.id
  const points = [{ id: 'a', text: 'A point' }]
  const theirs = Number(sqlite.prepare(`insert into subjects (account_id, code, name, colour) values (?, 'CSC9999', 'Theirs', '#123456')`).run(otherId()).lastInsertRowid)
  for (const [method, path, body] of [
    ['GET', `/api/sources/${note.id}`], ['PUT', `/api/sources/${note.id}`, { title: 'Mine now' }], ['DELETE', `/api/sources/${note.id}`],
    ['GET', `/api/keyfacts/${subjectId}`], ['POST', '/api/cards', { subjectId, cards: [{ front: 'Front', back: 'Back' }] }],
    ['PUT', `/api/topics/${star.id}`, { name: 'Mine now' }], ['DELETE', `/api/topics/${star.id}`],
    ['POST', '/api/topics', { subjectId, name: 'In your sky', selection: null, points }],
    ['POST', '/api/topics', { subjectId: theirs, sourceId: note.id, name: 'From your notes', selection: null, points }],
    ['POST', `/api/sources/${note.id}/topics`, { topics: [{ name: 'From your notes', selection: null, points }] }],
    ['POST', `/api/sittings/${sitting}/activity`, { seconds: 5 }],
  ]) {
    const res = await asOther(method, path, body)
    assert.deepEqual([res.status, res.body], [404, { error: 'Not found.' }], `${method} ${path}`)
  }
  assert.equal((await call('GET', `/api/sources/${note.id}`)).body.title, note.title)
  assert.equal((await call('GET', `/api/topics/${star.id}`)).body.topic.name, 'Comets')
  assert.equal(sqlite.prepare('select elapsed from sittings where id = ?').get(sitting).elapsed, 0)
  assert.equal(sqlite.prepare('select count(*) as n from cards where subject_id = ?').get(subjectId).n, 0)
  assert.equal((await call('POST', `/api/sittings/${sitting}/end`, { seconds: 1 })).status, 200)
  sqlite.prepare('delete from subjects where id = ?').run(theirs)
})

test("reads by number keep to the account even where a row names another account's", async () => {
  const theirSubject = Number(sqlite.prepare(`insert into subjects (account_id, code, name, colour) values (?, 'CSC9998', 'Theirs', '#123456')`).run(otherId()).lastInsertRowid)
  const theirSource = Number(sqlite.prepare(`insert into sources (account_id, subject_id, kind, title, content, created, updated)
    values (?, ?, 'note', 'Their notes', '{"blocks":[]}', 1, 1)`).run(otherId(), theirSubject).lastInsertRowid)
  const theirStar = Number(sqlite.prepare(`insert into topics (account_id, subject_id, source_kind, name, selection, points, created, updated, sky_x, sky_y)
    values (?, ?, 'keyfacts', 'Theirs', 'null', '[{"id":"z","text":"Their point"}]', 1, 1, 100, 100)`).run(otherId(), theirSubject).lastInsertRowid)
  // Rows no route can make: your star naming their source, and your sitting on their star.
  const mine = (await call('POST', '/api/topics', { subjectId: await subjectOf(), name: 'Pointing away', selection: null, points: [{ id: 'a', text: 'A' }] })).body
  sqlite.prepare('update topics set source_id = ? where id = ?').run(theirSource, mine.id)
  assert.equal((await call('GET', `/api/topics/${mine.id}`)).body.source, null, 'their source is never read as your star\'s')
  const sitting = Number(sqlite.prepare('insert into sittings (account_id, topic_id, started, active_at) values (?, ?, ?, ?)').run(sampleId, theirStar, Date.now(), Date.now()).lastInsertRowid)
  const round = await call('POST', `/api/sittings/${sitting}/rounds`, { kind: 'full', mode: 'typed', results: { z: 1 } })
  assert.deepEqual([round.status, round.body], [404, { error: 'Not found.' }])
  assert.equal(sqlite.prepare('select count(*) as n from rounds where sitting_id = ?').get(sitting).n, 0)
  sqlite.prepare('delete from sittings where id = ?').run(sitting)
  sqlite.prepare('delete from topics where id in (?, ?)').run(mine.id, theirStar)
  sqlite.prepare('delete from subjects where id = ?').run(theirSubject)
})

test('the caps say so in their own words: a topic of 2,001 points, and 201 cards at once', async () => {
  const subjectId = await subjectOf()
  const points = n => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, text: `Point ${i}` }))
  const many = await call('POST', '/api/topics', { subjectId, name: 'Too many', selection: null, points: points(2001) })
  assert.deepEqual([many.status, many.body], [400, { error: 'A topic can have up to 2,000 points.' }])
  const none = await call('POST', '/api/topics', { subjectId, name: 'None', selection: null, points: [] })
  assert.deepEqual([none.status, none.body], [400, { error: 'A topic needs at least one point.' }])
  const cards = n => call('POST', '/api/cards', { subjectId, cards: Array.from({ length: n }, (_, i) => ({ front: `F${i}`, back: `B${i}` })) })
  const lots = await cards(201)
  assert.deepEqual([lots.status, lots.body], [400, { error: 'Up to 200 cards can be sent at once.' }])
  assert.deepEqual((await cards(0)).body, { error: 'There are no cards to send.' })
})

test('a null where a point, a block or a card belongs is a 400 with a sentence, not a 500', async () => {
  const subjectId = await subjectOf()
  const point = { id: 'a', text: 'A point' }
  const star = await call('POST', '/api/topics', { subjectId, name: 'Nulls', selection: null, points: [point, null] })
  assert.deepEqual([star.status, star.body], [400, { error: 'A point could not be read.' }])
  const made = (await call('POST', '/api/topics', { subjectId, name: 'Nulls', selection: null, points: [point] })).body
  assert.deepEqual((await call('PUT', `/api/topics/${made.id}`, { points: [null] })).body, { error: 'A point could not be read.' })
  const other = await call('POST', '/api/sources', { subjectId, kind: 'template', title: 'T', content: { prompts: [] } })
  assert.deepEqual([other.status, other.body], [400, { error: 'That kind of source is unknown.' }])
  const note = await call('POST', '/api/sources', { subjectId, kind: 'note', title: 'N', content: { blocks: [null] } })
  assert.deepEqual([note.status, note.body], [400, { error: 'That note could not be read.' }])
  const cards = await call('POST', '/api/cards', { subjectId, cards: [{ front: 'Front', back: 'Back' }, null] })
  assert.deepEqual([cards.status, cards.body], [400, { error: 'A card could not be read.' }])
  assert.equal((await call('DELETE', `/api/topics/${made.id}`)).status, 200)
})

/** A change whose body is held back until `meanwhile` has run, as a slow connection holds it. */
function heldBack(method, path, body, meanwhile) {
  const text = JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = http.request(BASE + path, { method, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), Cookie: cookie } }, res => {
      let out = ''
      res.on('data', d => (out += d))
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(out) }))
    })
    req.on('error', reject)
    req.write(text.slice(0, 1))
    setTimeout(() => meanwhile().then(() => req.end(text.slice(1)), reject), 100)
  })
}

test('a source, star or sitting removed while a change to it was on its way is a 404 with a sentence, not a 500', async () => {
  const subjectId = await subjectOf()
  const note = (await call('POST', '/api/sources', { subjectId, kind: 'note', title: 'Going', content: { blocks: [] } })).body
  const put = await heldBack('PUT', `/api/sources/${note.id}`, { title: 'Renamed' }, () => call('DELETE', `/api/sources/${note.id}`))
  assert.deepEqual([put.status, put.body], [404, { error: 'Not found.' }])
  const star = async () => (await call('POST', '/api/topics', { subjectId, name: 'Going', selection: null, points: [{ id: 'a', text: 'A' }] })).body
  const first = await star()
  const rename = await heldBack('PUT', `/api/topics/${first.id}`, { name: 'Renamed' }, () => call('DELETE', `/api/topics/${first.id}`))
  assert.deepEqual([rename.status, rename.body], [404, { error: 'Not found.' }])
  const second = await star()
  const sitting = (await call('POST', '/api/sittings', { topicId: second.id })).body.id
  const round = await heldBack('POST', `/api/sittings/${sitting}/rounds`, { kind: 'full', mode: 'typed', results: { a: 1 } }, () => call('DELETE', `/api/topics/${second.id}`))
  assert.deepEqual([round.status, round.body], [404, { error: 'Not found.' }])
})

test("a sitting's number given to another account's new sitting while a finish or activity was on its way changes nothing of that sitting: a 404", async () => {
  // Sitting numbers are given again once the newest is deleted with its star, so the other account's next sitting takes it.
  const theirSubject = Number(sqlite.prepare(`insert into subjects (account_id, code, name, colour) values (?, 'CSC9997', 'Theirs', '#123456')`).run(otherId()).lastInsertRowid)
  const theirStar = Number(sqlite.prepare(`insert into topics (account_id, subject_id, source_kind, name, selection, points, created, updated, sky_x, sky_y)
    values (?, ?, 'keyfacts', 'Theirs', 'null', '[{"id":"z","text":"Their point"}]', 1, 1, 100, 100)`).run(otherId(), theirSubject).lastInsertRowid)
  try {
    for (const [path, body] of [['end', { seconds: 43_200 }], ['activity', { seconds: 43_200, target: 50 }]]) {
      const star = (await call('POST', '/api/topics', { subjectId: await subjectOf(), name: 'Going', selection: null, points: [{ id: 'a', text: 'A' }] })).body
      const mine = (await call('POST', '/api/sittings', { topicId: star.id })).body.id
      let theirs
      const held = await heldBack('POST', `/api/sittings/${mine}/${path}`, body, async () => {
        await call('DELETE', `/api/topics/${star.id}`)
        theirs = (await asOther('POST', '/api/sittings', { topicId: theirStar })).body.id
      })
      assert.equal(theirs, mine, 'the number was given again')
      assert.deepEqual([held.status, held.body], [404, { error: 'Not found.' }], path)
      const row = sqlite.prepare('select account_id, ended, seconds, elapsed, target from sittings where id = ?').get(theirs)
      assert.deepEqual({ ...row }, { account_id: otherId(), ended: null, seconds: 0, elapsed: 0, target: null }, `${path}: their sitting is untouched`)
      sqlite.prepare('delete from sittings where id = ?').run(theirs)
    }
  } finally {
    sqlite.prepare('delete from subjects where id = ?').run(theirSubject)
  }
})

test('a star that goes supernova at the end of its own sitting is marked seen, so Tonight does not play the moment for it', async () => {
  const star = (await call('POST', '/api/topics', { subjectId: await subjectOf(), name: 'Nova at once', selection: null, points: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] })).body
  const sitting = (await call('POST', '/api/sittings', { topicId: star.id })).body.id
  assert.equal((await call('POST', `/api/sittings/${sitting}/rounds`, { kind: 'full', mode: 'typed', results: { a: 0, b: 0 } })).status, 201)
  const end = await call('POST', `/api/sittings/${sitting}/end`, { seconds: 60 })
  assert.equal(end.body.after.stage, 'nova')
  assert.ok(!(await call('GET', '/api/home')).body.novaUnseen.includes(star.id))
  assert.equal((await call('DELETE', `/api/topics/${star.id}`)).status, 200)
})

test('the sources list counts slides, prompts or blocks from the kept count, never reading the contents', async () => {
  const note = (await call('GET', '/api/sources')).body.sources.find(s => s.kind === 'note')
  sqlite.prepare('update sources set item_count = 77 where id = ?').run(note.id)
  const again = (await call('GET', '/api/sources')).body.sources.find(s => s.id === note.id)
  assert.deepEqual(again.meta, { blocks: 77 })
  assert.equal(again.content, undefined)
  sqlite.prepare("update sources set item_count = json_array_length(content, '$.blocks') where id = ?").run(note.id)
})

test('signing out ends the session', async () => {
  const before = cookie
  assert.equal((await call('POST', '/api/logout', {})).status, 200)
  assert.equal(cookie, '')
  assert.equal((await call('GET', '/api/home', undefined, {}, before)).status, 401)
  assert.equal((await asOther('GET', '/api/home')).status, 200, "the other account's session is its own")
})
