// The database file and the sample sky, without a server: an older file opens and gains the new columns, and the
// sample account's stars sit at the mockup's places and stages whatever day of the week it is seeded.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { weekFigures, brightFigures, nextExam, novaUnseen } from '../server/stats.mjs'
import { subjectSlot, sampleSlot } from '../server/sky.mjs'
import { accountTopics, ensureSky, examsOf, skyStar, topicHistory } from '../server/sky-data.mjs'
import { MOCKUP_STARS } from './testing/mockup-sky.mjs'
import './testing/warnings.mjs'

process.env.TZ = 'Europe/London'
const { DatabaseSync } = await import('node:sqlite')
const { openDb } = await import('../server/db.mjs')
const { seedSample } = await import('../server/seed.mjs')

const HOUR = 3_600_000
const dirs = []
const freshDir = () => { const d = mkdtempSync(join(tmpdir(), 'blank-data-')); dirs.push(d); return d }
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }) })

test('the database opens again with its rows, for its owner only', () => {
  const dir = freshDir()
  const db = openDb(dir)
  const id = Number(db.run(`insert into accounts (username, display_name, created) values ('a', 'A', 1)`).lastInsertRowid)
  db.run('delete from accounts where id = ?', id)
  db.raw.close()
  const again = openDb(dir)
  assert.equal(Number(again.run(`insert into accounts (username, display_name, created) values ('b', 'B', 1)`).lastInsertRowid), id + 1, "a number is never given out twice")
  again.raw.close()
  assert.equal(statSync(join(dir, 'blank.db')).mode & 0o777, 0o600)
})

test("an account's subjects and exams are known by Tidal's id once each; other accounts and Blank's own rows don't clash", () => {
  const db = openDb(freshDir())
  const a = Number(db.run(`insert into accounts (username, display_name, created) values ('a', 'A', 1)`).lastInsertRowid)
  const b = Number(db.run(`insert into accounts (username, display_name, created) values ('b', 'B', 1)`).lastInsertRowid)
  const subject = (account, tidalId) => db.run(`insert into subjects (account_id, tidal_id, code, name, colour) values (?, ?, 'X', '', '#ffffff')`, account, tidalId)
  const exam = (account, tidalId) => db.run(`insert into exams (account_id, tidal_id, kind, name, at) values (?, ?, 'exam', 'X', 1)`, account, tidalId)
  for (const add of [subject, exam]) {
    add(a, 's1')
    assert.throws(() => add(a, 's1'), /UNIQUE/)
    add(b, 's1')
    add(a, null)
    add(a, null)
  }
  db.raw.close()
})

test("a topic's history is read for its own account only", () => {
  const db = openDb(freshDir())
  const owner = Number(db.run(`insert into accounts (username, display_name, created) values ('a', 'A', 1)`).lastInsertRowid)
  const other = Number(db.run(`insert into accounts (username, display_name, created) values ('b', 'B', 1)`).lastInsertRowid)
  seedSample(db, owner, Date.now())
  const topic = db.get(`select id from topics where account_id = ? and name = 'D-Day'`, owner).id
  const mine = topicHistory(db, owner, topic)
  assert.equal(mine.sittings.length, 4)
  assert.equal(mine.rounds.length, 6)
  const theirs = topicHistory(db, other, topic)
  assert.deepEqual([theirs.sittings.length, theirs.rounds.length, theirs.bySitting.size, theirs.scores.length], [0, 0, 0, 0])
  db.raw.close()
})

test("a topic's history reads only what the pages use: never a round's attempt or photo", () => {
  const db = openDb(freshDir())
  const owner = Number(db.run(`insert into accounts (username, display_name, created) values ('a', 'A', 1)`).lastInsertRowid)
  seedSample(db, owner, Date.now())
  const topic = db.get(`select id from topics where account_id = ? and name = 'D-Day'`, owner).id
  db.run(`update rounds set attempt = ?, photo = ? where sitting_id in (select id from sittings where topic_id = ?)`, 'x'.repeat(100_000), `${owner}-${'a'.repeat(24)}.jpg`, topic)
  const { sittings, rounds } = topicHistory(db, owner, topic)
  assert.deepEqual(Object.keys(rounds[0]).sort(), ['created', 'got', 'kind', 'looked', 'mode', 'n', 'results', 'sitting_id', 'total'])
  assert.deepEqual(Object.keys(sittings[0]).sort(), ['elapsed', 'ended', 'id', 'seconds', 'started', 'target'])
  db.raw.close()
})

test('topics and sources keep their counts with them, and the sky reads the kept count', () => {
  const db = openDb(freshDir())
  const owner = Number(db.run(`insert into accounts (username, display_name, created) values ('s', 'S', 1)`).lastInsertRowid)
  seedSample(db, owner, Date.now())
  assert.equal(db.get('select count(*) as n from topics where account_id = ? and point_count = json_array_length(points)', owner).n,
    db.get('select count(*) as n from topics where account_id = ?', owner).n, "the sample's stars")
  assert.equal(db.get(`select count(*) as n from sources where account_id = ? and item_count = json_array_length(content, '$.blocks')`, owner).n,
    db.get('select count(*) as n from sources where account_id = ?', owner).n, "the sample's notes")
  const star = db.get('select id from topics where account_id = ? limit 1', owner).id
  db.run('update topics set point_count = 99 where id = ?', star)
  assert.equal(accountTopics(db, owner, Date.now()).find(t => t.id === star).pointCount, 99, 'the kept count, not the points parsed')
  db.raw.close()
})

test("a stop of Tidal's timer cut short by a restart becomes a stop owed on its subject, once, however often the file opens", () => {
  const dir = freshDir()
  openDb(dir).raw.close()
  // Finished sittings that still have Tidal's timer: the server went down before their stops were made.
  const old = new DatabaseSync(join(dir, 'blank.db'))
  old.exec(`
    insert into accounts (id, username, display_name, created) values (1, 'nathaniel', 'Nathaniel', 1);
    insert into subjects (id, account_id, code, name, colour, tidal_id) values (1, 1, 'CSC2032', 'Algorithms', '#45e6cf', 'tidal-subject'),
      (2, 1, 'OWN1001', '', '#ffffff', null);
    insert into topics (id, account_id, subject_id, source_kind, name, selection, points, created, updated) values
      (1, 1, 1, 'keyfacts', 'Bellman-Ford', 'null', '[]', 1, 1), (2, 1, 2, 'keyfacts', 'Own', 'null', '[]', 1, 1);
    insert into sittings (id, account_id, topic_id, started, ended, tidal_started) values
      (1, 1, 1, 100, 200, 1), (2, 1, 1, 300, 400, 1), (3, 1, 1, 500, null, 1), (4, 1, 2, 600, 700, 1);`)
  old.close()
  for (let i = 0; i < 2; i++) {
    const db = openDb(dir)
    assert.deepEqual(db.all('select account_id, subject, since from owed_stops').map(r => ({ ...r })), [{ account_id: 1, subject: 'tidal-subject', since: 400 }],
      'one stop owed on the subject, since the later end')
    assert.deepEqual(db.all('select id, tidal_started from sittings order by id').map(r => [r.id, r.tidal_started]), [[1, 0], [2, 0], [3, 1], [4, 0]],
      'the sitting that goes on keeps its timer')
    db.raw.close()
  }
})

test("deleted rows leave nothing readable in the database's files, and their space goes back to the disk", () => {
  const dir = freshDir()
  const db = openDb(dir)
  const owner = Number(db.run(`insert into accounts (username, display_name, created) values ('a', 'A', 1)`).lastInsertRowid)
  const subject = Number(db.run(`insert into subjects (account_id, code, name, colour) values (?, 'S', 'S', '#7c9cff')`, owner).lastInsertRowid)
  const secret = 'SECRETWORDS'
  for (let i = 0; i < 40; i++) {
    db.run(`insert into sources (account_id, subject_id, kind, title, content, created, updated) values (?, ?, 'note', 'N', ?, 1, 1)`, owner, subject, JSON.stringify({ blocks: [secret.repeat(2000)] }))
  }
  db.shrink()
  const size = () => statSync(join(dir, 'blank.db')).size
  const full = size()
  db.run('delete from sources')
  db.shrink()
  assert.ok(size() < full / 4, `${full} to ${size()} bytes`)
  for (const name of ['blank.db', 'blank.db-wal']) assert.ok(!readFileSync(join(dir, name)).includes(secret), name)
  db.raw.close()
})

test('a database from before its space could be given back is written afresh once, with every row', () => {
  const dir = freshDir()
  const db = openDb(dir)
  db.run(`insert into accounts (username, display_name, created) values ('a', 'A', 1)`)
  db.raw.exec('pragma auto_vacuum = none; vacuum;')
  assert.equal(db.raw.prepare('pragma auto_vacuum').get().auto_vacuum, 0)
  db.raw.close()
  const again = openDb(dir)
  assert.equal(again.raw.prepare('pragma auto_vacuum').get().auto_vacuum, 2)
  assert.equal(again.get('select username from accounts').username, 'a')
  again.raw.close()
})

test('a subject crowded with stars, as an older sky could be, places its next one just past them', () => {
  const db = openDb(freshDir())
  const owner = Number(db.run(`insert into accounts (username, display_name, created) values ('a', 'A', 1)`).lastInsertRowid)
  const region = subjectSlot(8)
  const subject = Number(db.run(`insert into subjects (account_id, code, name, colour, slot, sky_cx, sky_cy, sky_r) values (?, 'CSC2032', 'Algorithms', '#7c9cff', 8, ?, ?, ?)`,
    owner, region.cx, region.cy, region.r).lastInsertRowid)
  // 150 of the subject's stars every 30 px out from its centre: nowhere among them is 130 from them all.
  const grid = []
  for (let x = region.cx - 300; x <= region.cx + 300; x += 30) for (let y = region.cy - 300; y <= region.cy + 300; y += 30) grid.push({ x, y })
  grid.sort((a, b) => Math.hypot(a.x - region.cx, a.y - region.cy) - Math.hypot(b.x - region.cx, b.y - region.cy))
  const topic = (x, y) => Number(db.run(`insert into topics (account_id, subject_id, source_kind, name, selection, points, created, updated, sky_x, sky_y)
    values (?, ?, 'keyfacts', 'Star', 'null', '[]', 1, 1, ?, ?)`, owner, subject, x, y).lastInsertRowid)
  for (const p of grid.slice(0, 150)) topic(p.x, p.y)
  const fresh = topic(null, null)
  ensureSky(db, owner)
  const at = db.get('select sky_x as x, sky_y as y from topics where id = ?', fresh)
  const nearestOwn = Math.min(...grid.slice(0, 150).map(p => Math.hypot(at.x - p.x, at.y - p.y)))
  assert.ok(nearestOwn >= 130 && nearestOwn <= 260, `placed at ${at.x}, ${at.y}, ${nearestOwn.toFixed(1)} from its nearest star`)
  db.raw.close()
})

test("new stars keep 240 from another subject's constellation, even where their regions overlap", () => {
  const db = openDb(freshDir())
  const owner = Number(db.run(`insert into accounts (username, display_name, created) values ('a', 'A', 1)`).lastInsertRowid)
  // The sample's slots 1 and 2 overlap by 120 px, top right and bottom right, as an older sky's regions can.
  const subjects = [1, 2].map(slot => {
    const { cx, cy, r } = sampleSlot(slot)
    return Number(db.run(`insert into subjects (account_id, code, name, colour, slot, sky_cx, sky_cy, sky_r) values (?, ?, 'S', '#7c9cff', ?, ?, ?, ?)`,
      owner, `CSC${slot}`, slot, cx, cy, r).lastInsertRowid)
  })
  for (let k = 0; k < 25; k++) {
    for (const subject of subjects) {
      db.run(`insert into topics (account_id, subject_id, source_kind, name, selection, points, created, updated)
        values (?, ?, 'keyfacts', 'Star', 'null', '[]', 1, 1)`, owner, subject)
    }
  }
  ensureSky(db, owner)
  const stars = db.all('select subject_id as subjectId, sky_x as x, sky_y as y from topics where account_id = ?', owner)
  assert.equal(stars.length, 50)
  for (const a of stars) {
    for (const b of stars) {
      if (a.subjectId !== b.subjectId) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 240, `${a.x}, ${a.y} and ${b.x}, ${b.y}`)
    }
  }
  db.raw.close()
})

// Each moment is a different place in the week: the sample must read the same at all of them.
const MOMENTS = [
  ['a Tuesday evening', new Date(2026, 11, 15, 20, 0)],
  ['twenty minutes into a Monday', new Date(2026, 11, 14, 0, 20)],
  ['Monday lunchtime', new Date(2026, 11, 14, 12, 30)],
  ['a Thursday morning', new Date(2026, 11, 17, 9, 10)],
  ['late on the Sunday the clocks go back', new Date(2026, 9, 25, 23, 50)],
  ['the Sunday the clocks go forward', new Date(2027, 2, 28, 18, 0)],
]

test('the sample sky matches the mockup and reads the same on any day of the week', () => {
  const db = openDb(freshDir())
  for (const [when, date] of MOMENTS) {
    const now = date.getTime()
    const accountId = Number(db.run('insert into accounts (username, display_name, created) values (?, ?, ?)', when, 'Sample', now).lastInsertRowid)
    seedSample(db, accountId, now)

    const subjects = db.all('select * from subjects where account_id = ? order by slot', accountId)
    assert.deepEqual(subjects.map(s => [s.code, s.name, s.colour, s.slot]), [
      ['World War II', '', '#45e6cf', 0],
      ['Artificial Intelligence', '', '#56e896', 1],
      ['The Solar System', '', '#b592ff', 2],
    ])
    for (const s of subjects) assert.equal(s.sky_r, sampleSlot(s.slot).r)
    const codeOf = new Map(subjects.map(s => [s.id, s.code]))

    const sky = accountTopics(db, accountId, now)
    assert.equal(sky.length, 28, when)
    for (const want of MOCKUP_STARS) {
      const star = sky.find(t => t.name === want.name)
      assert.ok(star, `${want.name} is missing`)
      assert.equal(star.star.stage, want.stage, `${when}: ${want.name} is ${star.star.stage}, not ${want.stage}`)
      assert.equal(codeOf.get(star.subjectId), want.code, want.name)
      assert.equal(star.x, want.x, want.name)
      assert.equal(star.y, want.y, want.name)
      assert.ok(star.pointCount >= 4 && star.pointCount <= 8, `${want.name} has ${star.pointCount} points`)
    }
    const byName = name => sky.find(t => t.name === name)
    assert.equal(byName('D-Day').star.daysLeft, 2, when)
    assert.equal(byName('Black holes').star.daysLeft, 4, when)
    assert.ok(Math.abs(byName('Neural networks').star.novaAt - (now - 3 * HOUR)) < 60_000, when)
    assert.deepEqual(novaUnseen(sky, now), [byName('Neural networks').id], when)

    // Every round's marks add up to its score and cover what it should; every sitting ended before now.
    // What was written in it is what it got, so a sitting can be looked back at.
    for (const r of db.all(`select r.kind, r.attempt, r.results, r.got, r.total, t.name, t.points from rounds r
      join sittings s on s.id = r.sitting_id join topics t on t.id = s.topic_id where t.account_id = ?`, accountId)) {
      const results = JSON.parse(r.results)
      const marks = Object.values(results)
      const points = JSON.parse(r.points)
      assert.equal(marks.reduce((a, b) => a + b, 0), r.got, r.name)
      assert.equal(marks.length, r.total, r.name)
      if (r.kind !== 'missed') assert.equal(r.total, points.length, r.name)
      assert.equal(r.attempt, points.filter(p => results[p.id] === 1).map(p => p.text).join('\n'), r.name)
    }
    for (const s of db.all('select started, ended from sittings where account_id = ?', accountId)) assert.ok(s.started < s.ended && s.ended <= now, when)

    const bright = brightFigures(sky.map(skyStar))
    assert.deepEqual([bright.bright, bright.total, bright.trouble, bright.lost, bright.notLit], [12, 28, 6, 3, 7], when)
    assert.equal(bright.first.name, 'D-Day')
    assert.equal(bright.first.daysLeft, 2)

    const { week, healed } = weekFigures(sky, now)
    assert.equal(week.sittings, 5, when)
    assert.equal(week.seconds, 2 * 3600 + 10 * 60, when)
    assert.equal(week.subjects, 3, when)
    assert.equal(week.longest.seconds, 48 * 60, when)
    assert.equal(healed.count, 3, when)
    assert.deepEqual(healed.names, ['Stalingrad', 'Machine learning', 'The Blitz'], when)
    assert.equal(healed.last.name, 'Stalingrad')
    assert.equal(`${healed.last.got} of ${healed.last.total}`, '6 of 7')
    assert.deepEqual(healed.biggest, { name: 'Machine learning', from: 'remnant', to: 'shining' }, when)

    const exams = examsOf(db, accountId)
    assert.equal(exams.length, 3)
    const next = nextExam(exams, now)
    assert.equal(next.days, 30, when)
    assert.equal(codeOf.get(next.subjectId), 'World War II')
    assert.equal(new Date(next.at).getHours(), 9)
    assert.equal(new Date(next.at).getMinutes(), 30)
    assert.equal(next.durationMin, 90)
    assert.equal(next.location, 'Exam hall to be confirmed')
    assert.equal(next.notes, 'Closed book. Section A short answers, section B two essay questions.')
  }
  db.raw.close()
})

test("each sitting carries what Tidal said at its finish, so the week can say whether Tidal counted it", () => {
  const db = openDb(freshDir())
  const account = Number(db.run(`insert into accounts (username, display_name, created) values ('t', 'T', 1)`).lastInsertRowid)
  const subject = Number(db.run(`insert into subjects (account_id, code, name, colour) values (?, 'CSC2032', 'Algorithms', '#45e6cf')`, account).lastInsertRowid)
  const topic = Number(db.run(`insert into topics (account_id, subject_id, source_kind, name, selection, points, created, updated)
    values (?, ?, 'note', 'Heaps', 'null', '[{"id":"a","text":"x"}]', 1, 1)`, account, subject).lastInsertRowid)
  const at = new Date(2026, 11, 16, 12, 0).getTime() // a Wednesday
  for (const [ago, tidal] of [[2, 'counted'], [1, 'off']]) {
    const ended = at - ago * HOUR
    const sitting = Number(db.run('insert into sittings (account_id, topic_id, started, ended, seconds, tidal) values (?, ?, ?, ?, 600, ?)',
      account, topic, ended - 600_000, ended, tidal).lastInsertRowid)
    db.run(`insert into rounds (sitting_id, n, kind, mode, results, got, total, created) values (?, 1, 'full', 'typed', '{"a":1}', 1, 1, ?)`, sitting, ended)
  }
  const topics = accountTopics(db, account, at)
  assert.deepEqual(topics[0].sittings.map(s => s.tidal), ['counted', 'off'])
  assert.equal(weekFigures(topics, at).week.inTidal, 'some')
  db.run(`update sittings set tidal = 'counted'`)
  assert.equal(weekFigures(accountTopics(db, account, at), at).week.inTidal, 'all')
  db.raw.close()
})
