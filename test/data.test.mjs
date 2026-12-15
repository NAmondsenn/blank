// The database file and the sample sky, without a server: an older file opens and gains the new columns, and the
// sample account's stars sit at the mockup's places and stages whatever day of the week it is seeded.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { weekFigures, brightFigures, nextExam, novaUnseen } from '../server/stats.mjs'
import { subjectSlot } from '../server/sky.mjs'
import { accountTopics, examsOf, skyStar } from '../server/sky-data.mjs'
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

test('an older database file opens, gains the new columns and the exams table, and keeps its rows', () => {
  const dir = freshDir()
  const old = new DatabaseSync(join(dir, 'blank.db'))
  old.exec(`
    create table accounts (id integer primary key, username text not null unique collate nocase, display_name text not null, created integer not null);
    create table subjects (id integer primary key, account_id integer not null references accounts(id) on delete cascade,
      code text not null, name text not null, colour text not null, exam_date text);
    create table topics (id integer primary key, account_id integer not null references accounts(id) on delete cascade,
      subject_id integer not null references subjects(id) on delete cascade, source_id integer, source_kind text not null,
      name text not null, selection text not null, points text not null, created integer not null, updated integer not null);
    insert into accounts values (1, 'nathaniel', 'Nathaniel', 1);
    insert into subjects values (1, 1, 'CSC2031', 'Security Programming', '#f472b6', '2027-01-14');
    insert into topics values (1, 1, 1, null, 'keyfacts', 'Hashing', 'null', '[{"id":"a","text":"x"}]', 1, 1);`)
  old.close()

  for (let i = 0; i < 2; i++) {
    const db = openDb(dir)
    const columns = table => db.all(`pragma table_info(${table})`).map(c => c.name)
    for (const c of ['slot', 'sky_cx', 'sky_cy', 'sky_r', 'gone']) assert.ok(columns('subjects').includes(c), c)
    for (const c of ['sky_x', 'sky_y', 'nova_seen_at']) assert.ok(columns('topics').includes(c), c)
    assert.ok(columns('exams').includes('duration_min'))
    const subject = db.get('select * from subjects where id = 1')
    assert.equal(subject.code, 'CSC2031')
    assert.equal(subject.slot, null)
    assert.equal(subject.gone, 0)
    assert.equal(db.get('select name, sky_x from topics where id = 1').name, 'Hashing')
    db.raw.close()
  }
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
      ['CSC2032', 'Algorithm Design and Analysis', '#45e6cf', 0],
      ['CSC2031', 'Security Programming', '#56e896', 1],
      ['CSC2035', 'Software Systems Design and Implementation', '#b592ff', 2],
    ])
    for (const s of subjects) assert.equal(s.sky_r, subjectSlot(s.slot).r)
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
    assert.equal(byName('Bellman-Ford').star.daysLeft, 2, when)
    assert.equal(byName('Concurrency hazards').star.daysLeft, 4, when)
    assert.ok(Math.abs(byName('Cross-site scripting').star.novaAt - (now - 3 * HOUR)) < 60_000, when)
    assert.deepEqual(novaUnseen(sky, now), [byName('Cross-site scripting').id], when)

    // Every round's marks add up to its score and cover what it should; every sitting ended before now.
    for (const r of db.all(`select r.kind, r.results, r.got, r.total, t.name, json_array_length(t.points) as points from rounds r
      join sittings s on s.id = r.sitting_id join topics t on t.id = s.topic_id where t.account_id = ?`, accountId)) {
      const marks = Object.values(JSON.parse(r.results))
      assert.equal(marks.reduce((a, b) => a + b, 0), r.got, r.name)
      assert.equal(marks.length, r.total, r.name)
      if (r.kind !== 'missed') assert.equal(r.total, r.points, r.name)
    }
    for (const s of db.all('select started, ended from sittings where account_id = ?', accountId)) assert.ok(s.started < s.ended && s.ended <= now, when)

    const bright = brightFigures(sky.map(skyStar))
    assert.deepEqual([bright.bright, bright.total, bright.trouble, bright.lost, bright.notLit], [12, 28, 6, 3, 7], when)
    assert.equal(bright.first.name, 'Bellman-Ford')
    assert.equal(bright.first.daysLeft, 2)

    const { week, healed } = weekFigures(sky, now)
    assert.equal(week.sittings, 5, when)
    assert.equal(week.seconds, 2 * 3600 + 10 * 60, when)
    assert.equal(week.subjects, 3, when)
    assert.equal(week.longest.seconds, 48 * 60, when)
    assert.equal(healed.count, 3, when)
    assert.deepEqual(healed.names, ["Dijkstra's algorithm", 'SQL injection', 'Hashing'], when)
    assert.equal(healed.last.name, "Dijkstra's algorithm")
    assert.equal(`${healed.last.got} of ${healed.last.total}`, '6 of 7')
    assert.deepEqual(healed.biggest, { name: 'SQL injection', from: 'remnant', to: 'shining' }, when)

    const exams = examsOf(db, accountId)
    assert.equal(exams.length, 3)
    const next = nextExam(exams, now)
    assert.equal(next.days, 30, when)
    assert.equal(codeOf.get(next.subjectId), 'CSC2032')
    assert.equal(new Date(next.at).getHours(), 9)
    assert.equal(new Date(next.at).getMinutes(), 30)
    assert.equal(next.durationMin, 120)
    assert.equal(next.location, 'Exam hall to be confirmed')
    assert.equal(next.notes, 'Closed book. Section A short answers, section B two long questions.')
  }
  db.raw.close()
})
