// Tonight's words (src/lib/tonight.ts): the four figures, durations and days, the lists' order and lines, the
// supernova moment's sentence. They run here with Node's type stripping, like test/sky.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  durationText, minutesText, dayWord, examWhenText, examDaysText, listText, examFigure, brightFigure, weekFigure,
  healedFigure, listOrder, leftText, leftParts, needLine, novaText, urgentSubject, chipText, momentStar,
  waitingText, waitingSentText,
} from '../src/lib/tonight.ts'

process.env.TZ = 'Europe/London'
const DAY = 86_400_000
const HOUR = 3_600_000
const NOW = new Date(2026, 11, 15, 18, 0).getTime() // Tuesday 15 December, 6pm

const NOT_LIT = { stage: 'new', life: 0, lifeDays: null, daysLeft: null, novaAt: null, fade: 0, lastTested: null, lastScore: null, brightFor: null }
const state = (stage, over = {}) => ({ ...NOT_LIT, stage, lifeDays: stage === 'new' ? null : 20, lastTested: stage === 'new' ? null : NOW - 5 * DAY, ...over })
const star = (id, stage, over = {}, subjectId = 1) => ({ id, subjectId, name: `Star ${id}`, x: id * 100, y: 300, star: state(stage, over), pointCount: 5, rounds: 1 })

// ---------- durations and days ----------

test('time as a figure: hours and minutes, whole hours, minutes, and a little under a minute', () => {
  assert.equal(durationText(7800), '2h 10m')
  assert.equal(durationText(7200), '2h')
  assert.equal(durationText(2880), '48m')
  assert.equal(durationText(3580), '1h') // 59.7 minutes round to the hour
  assert.equal(durationText(20), 'Under 1m')
})

test('time in a sentence: "48 min", "1h 15m", "1h"', () => {
  assert.equal(minutesText(2880), '48 min')
  assert.equal(minutesText(4500), '1h 15m')
  assert.equal(minutesText(3600), '1h')
  assert.equal(minutesText(20), 'under a minute')
})

test('a day this week in words, by the calendar: today, yesterday, else its name', () => {
  assert.equal(dayWord(NOW - 3 * HOUR, NOW), 'today')
  assert.equal(dayWord(new Date(2026, 11, 14, 23, 30).getTime(), new Date(2026, 11, 15, 0, 10).getTime()), 'yesterday')
  assert.equal(dayWord(NOW - 2 * DAY, NOW), 'Sunday')
  assert.equal(dayWord(NOW - 6 * DAY, NOW), 'Wednesday')
})

test('when an exam is: its day, and from and to when it has a length', () => {
  const at = new Date(2027, 0, 14, 9, 30).getTime()
  assert.equal(examWhenText(at, 120), 'Thursday 14 January, 9:30 to 11:30')
  assert.equal(examWhenText(at, null), 'Thursday 14 January, 9:30')
  assert.equal(examWhenText(new Date(2027, 0, 22, 14, 0).getTime(), 90), 'Friday 22 January, 14:00 to 15:30')
})

test("how far off an exam is: today, tomorrow, or a number of days", () => {
  assert.equal(examDaysText(0), 'Today')
  assert.equal(examDaysText(1), 'Tomorrow')
  assert.equal(examDaysText(30), '30 days')
})

test('names as a sentence lists them, and past the most it names, how many more', () => {
  assert.equal(listText([]), '')
  assert.equal(listText(['Heaps']), 'Heaps')
  assert.equal(listText(['Heaps', 'Hashing']), 'Heaps and Hashing')
  assert.equal(listText(['Heaps', 'Hashing', 'Greedy algorithms']), 'Heaps, Hashing and Greedy algorithms')
  assert.equal(listText(['A', 'B', 'C', 'D', 'E']), 'A, B, C and 2 more')
  assert.equal(listText(['A', 'B', 'C', 'D']), 'A, B, C and 1 more')
})

// ---------- the four figures (his note 4: label, big text, then title, time and details) ----------

const EXAM = {
  id: 1, subjectId: 1, kind: 'exam', name: 'CSC2032 written exam', at: new Date(2027, 0, 14, 9, 30).getTime(),
  location: 'Exam hall to be confirmed', notes: 'Closed book. Section A short answers, section B two long questions.', durationMin: 120, days: 30,
}

test('next exam: how far off, then its name, its time and where it is with its notes', () => {
  const f = examFigure(EXAM)
  assert.equal(f.label, 'Next exam:', 'with the colon, as his note 4 has it (pages M8)')
  assert.equal(f.value, '30 days')
  assert.equal(f.title, 'CSC2032 written exam')
  assert.equal(f.time, 'Thursday 14 January, 9:30 to 11:30')
  assert.equal(f.detail, 'Exam hall to be confirmed. Closed book. Section A short answers, section B two long questions.')
  assert.equal(f.empty, false)
  assert.equal(examFigure({ ...EXAM, days: 1 }).value, 'Tomorrow')
  assert.equal(examFigure({ ...EXAM, days: 0 }).value, 'Today')
})

test('next exam details: a place that already ends a sentence, a place alone, notes alone, neither', () => {
  assert.equal(examFigure({ ...EXAM, location: 'Sports hall.' }).detail, 'Sports hall. Closed book. Section A short answers, section B two long questions.')
  assert.equal(examFigure({ ...EXAM, notes: '' }).detail, 'Exam hall to be confirmed')
  assert.equal(examFigure({ ...EXAM, location: '  ' }).detail, 'Closed book. Section A short answers, section B two long questions.')
  assert.equal(examFigure({ ...EXAM, location: '', notes: '' }).detail, '')
})

test('no exam: an invitation to add them in Tidal, not an empty box', () => {
  assert.deepEqual(examFigure(null), {
    label: 'Next exam:', value: 'None yet', title: 'No exams in Tidal yet', time: '', detail: 'Add them in Tidal and they show here.', empty: true,
  })
})

const BRIGHT = { bright: 12, total: 28, trouble: 6, lost: 3, notLit: 7, first: { id: 1, name: 'Bellman-Ford', daysLeft: 2 } }

test('still bright: how many of all, how many in trouble, dying and lost, and the one that goes first', () => {
  const f = brightFigure(BRIGHT, 2)
  assert.equal(f.label, 'Still bright')
  assert.equal(f.value, '12 of 28')
  assert.equal(f.title, '6 stars in trouble')
  assert.equal(f.time, '2 dying, 3 lost')
  assert.equal(f.detail, 'Bellman-Ford goes first, in 2 days')
  assert.equal(f.empty, false)
})

test('still bright counts: the worst news leads, and nothing is said about what there is none of', () => {
  assert.equal(brightFigure({ ...BRIGHT, trouble: 1 }, 1).title, '1 star in trouble')
  assert.equal(brightFigure({ ...BRIGHT, lost: 0 }, 2).time, '2 dying')
  assert.equal(brightFigure({ ...BRIGHT, lost: 1 }, 0).time, '1 lost')
  assert.equal(brightFigure({ ...BRIGHT, lost: 0 }, 0).time, '')
  // Nothing in trouble: the lost ones lead, and with none lost either, all is well.
  assert.equal(brightFigure({ ...BRIGHT, trouble: 0, lost: 1 }, 0).title, '1 star lost')
  assert.equal(brightFigure({ ...BRIGHT, trouble: 0, lost: 3 }, 0).title, '3 stars lost')
  assert.equal(brightFigure({ ...BRIGHT, trouble: 0, lost: 3 }, 0).time, '')
  assert.equal(brightFigure({ ...BRIGHT, trouble: 0, lost: 0 }, 0).title, 'None in trouble')
})

test('the star that goes first: today, tomorrow, in days, and in weeks once it is far off', () => {
  const first = daysLeft => brightFigure({ ...BRIGHT, first: { id: 1, name: 'Heaps', daysLeft } }, 0).detail
  assert.equal(first(0), 'Heaps goes first, today')
  assert.equal(first(1), 'Heaps goes first, tomorrow')
  assert.equal(first(13), 'Heaps goes first, in 13 days')
  assert.equal(first(40), 'Heaps goes first, in about 6 weeks')
})

test('still bright with nothing bright: words, never a zero', () => {
  const none = brightFigure({ bright: 0, total: 0, trouble: 0, lost: 0, notLit: 0, first: null }, 0)
  assert.deepEqual(none, { label: 'Still bright', value: 'Empty sky', title: 'No stars yet', time: '', detail: 'Make a topic and test it once to light it.', empty: true })
  const unlit = brightFigure({ bright: 0, total: 3, trouble: 0, lost: 0, notLit: 3, first: null }, 0)
  assert.deepEqual(unlit, { label: 'Still bright', value: 'None lit yet', title: '3 stars in your sky', time: '', detail: 'Test one to light it.', empty: true })
  const lost = brightFigure({ bright: 0, total: 5, trouble: 0, lost: 4, notLit: 1, first: null }, 0)
  assert.equal(lost.value, 'None')
  assert.equal(lost.title, '4 stars lost')
  assert.equal(lost.detail, '1 star not lit yet')
  assert.equal(brightFigure({ bright: 0, total: 2, trouble: 0, lost: 2, notLit: 0, first: null }, 0).detail, 'Reignite one to bring it back.')
  // One topic, lost (the 19 Dec screenshot read "None of 1", "None in trouble", "None dying, 1 lost").
  assert.deepEqual(brightFigure({ bright: 0, total: 1, trouble: 0, lost: 1, notLit: 0, first: null }, 0),
    { label: 'Still bright', value: 'None', title: '1 star lost', time: '', detail: 'Reignite it to bring it back.', empty: false })
})

const WEEK = { seconds: 7800, sittings: 5, subjects: 3, longest: { seconds: 2880, at: NOW - 2 * DAY }, inTidal: 'all' }

test('revising this week: the time, counted in Tidal, the sittings across subjects and the longest', () => {
  const f = weekFigure(WEEK, NOW)
  assert.equal(f.label, 'Revising this week')
  assert.equal(f.value, '2h 10m')
  assert.equal(f.title, 'Counted in Tidal')
  assert.equal(f.time, '5 sittings across 3 subjects')
  assert.equal(f.detail, 'Longest 48 min, Sunday')
  assert.equal(f.empty, false)
})

test('revising this week, one subject, one sitting, and none', () => {
  assert.equal(weekFigure({ ...WEEK, subjects: 1 }, NOW).time, '5 sittings in 1 subject')
  const one = weekFigure({ seconds: 2880, sittings: 1, subjects: 1, longest: { seconds: 2880, at: NOW - HOUR }, inTidal: 'all' }, NOW)
  assert.equal(one.time, '1 sitting')
  assert.equal(one.detail, '48 min, today')
  assert.deepEqual(weekFigure({ seconds: 0, sittings: 0, subjects: 0, longest: null, inTidal: 'none' }, NOW), {
    label: 'Revising this week', value: 'No time yet', title: 'No sittings this week', time: '', detail: 'Test a star and the time shows here.', empty: true,
  })
})

test("revising this week says whether Tidal counted the time: all of it, some of it or none (ruling R22)", () => {
  assert.equal(weekFigure({ ...WEEK, inTidal: 'all' }, NOW).title, 'Counted in Tidal')
  assert.equal(weekFigure({ ...WEEK, inTidal: 'some' }, NOW).title, 'Partly counted in Tidal')
  assert.equal(weekFigure({ ...WEEK, inTidal: 'none' }, NOW).title, 'Not counted in Tidal')
})

test("revising this week in a sample (inTidal null) says nothing about Tidal: the sittings, then the longest", () => {
  const f = weekFigure({ ...WEEK, inTidal: null }, NOW)
  assert.deepEqual([f.value, f.title, f.time, f.detail], ['2h 10m', '5 sittings across 3 subjects', 'Longest 48 min, Sunday', ''])
  assert.ok(!JSON.stringify(f).includes('Tidal'))
  const one = weekFigure({ seconds: 2880, sittings: 1, subjects: 1, longest: { seconds: 2880, at: NOW - HOUR }, inTidal: null }, NOW)
  assert.deepEqual([one.title, one.time, one.detail], ['1 sitting', '48 min, today', ''])
  assert.equal(weekFigure({ seconds: 0, sittings: 0, subjects: 0, longest: null, inTidal: null }, NOW).title, 'No sittings this week')
})

const HEALED = {
  count: 3, names: ['Heaps', 'Hashing', 'Greedy algorithms'], last: { name: 'Heaps', at: NOW - 2 * HOUR, got: 4, total: 4 },
  biggest: { name: 'Heaps', from: 'giant', to: 'shining' },
}

test('healed this week: how many, their names, the last and the biggest change', () => {
  const f = healedFigure(HEALED, NOW)
  assert.equal(f.label, 'Healed this week')
  assert.equal(f.value, '3')
  assert.equal(f.title, 'Heaps, Hashing and Greedy algorithms')
  assert.equal(f.time, 'Last healed today, 4 of 4')
  assert.equal(f.detail, 'Heaps went from red giant to shining')
  assert.equal(f.empty, false)
})

test('healed this week: one, and none', () => {
  const one = healedFigure({ count: 1, names: ['SQL injection'], last: { name: 'SQL injection', at: NOW - DAY, got: 6, total: 7 }, biggest: { name: 'SQL injection', from: 'remnant', to: 'cooling' } }, NOW)
  assert.equal(one.value, '1')
  assert.equal(one.title, 'SQL injection')
  assert.equal(one.time, 'Healed yesterday, 6 of 7')
  assert.equal(one.detail, 'SQL injection went from remnant to cooling')
  assert.deepEqual(healedFigure({ count: 0, names: [], last: null, biggest: null }, NOW), {
    label: 'Healed this week', value: 'Nothing yet', title: 'No stars healed this week', time: '', detail: 'Test a red giant or a dying star to heal it.', empty: true,
  })
})

test('an empty account: each figure has its own quiet words, never the same four times, and none asks for what needs a subject', () => {
  const figures = [
    examFigure(null),
    brightFigure({ bright: 0, total: 0, trouble: 0, lost: 0, notLit: 0, first: null }, 0, false),
    weekFigure({ seconds: 0, sittings: 0, subjects: 0, longest: null, inTidal: 'none' }, NOW),
    healedFigure({ count: 0, names: [], last: null, biggest: null }, NOW),
  ]
  assert.ok(figures.every(f => f.empty))
  assert.equal(new Set(figures.map(f => f.value)).size, 4, figures.map(f => f.value).join(', '))
  assert.equal(figures[0].value, 'None yet')
  // With no subject in Tidal there is nothing to make a topic in yet: the way on is Tidal.
  assert.equal(figures[1].detail, 'Add a subject in Tidal first.')
})

// ---------- the lists ----------

test("a constellation's list: dying, supernovas, red giants, remnants, cooling, shining, then the ones not lit", () => {
  const stars = [
    star(1, 'shining', { life: 0.9 }), star(2, 'new'), star(3, 'cooling', { life: 0.6 }), star(4, 'remnant', { novaAt: NOW - 9 * DAY }),
    star(5, 'giant', { life: 0.3 }), star(6, 'nova', { novaAt: NOW - HOUR }), star(7, 'dying', { life: 0.1 }),
  ]
  assert.deepEqual(listOrder(stars).map(s => s.id), [7, 6, 5, 4, 3, 1, 2])
})

test('within a stage the list puts first the one that goes soonest, the newest supernova, the first not lit', () => {
  const stars = [
    star(1, 'dying', { life: 0.2, lifeDays: 10 }), star(2, 'dying', { life: 0.1, lifeDays: 10 }),
    star(3, 'remnant', { novaAt: NOW - 9 * DAY }), star(4, 'remnant', { novaAt: NOW - 3 * DAY }),
    star(5, 'cooling', { life: 0.7, lifeDays: 40 }), star(6, 'cooling', { life: 0.6, lifeDays: 10 }),
    star(9, 'new'), star(8, 'new'),
  ]
  assert.deepEqual(listOrder(stars).map(s => s.id), [2, 1, 4, 3, 6, 5, 8, 9])
})

test("how long a star in trouble has left in two parts, for the row's two lines: '2 days' then 'left'", () => {
  assert.deepEqual(leftParts(state('dying', { daysLeft: 2 })), ['2 days', 'left'])
  assert.deepEqual(leftParts(state('dying', { daysLeft: 1 })), ['1 day', 'left'])
  assert.deepEqual(leftParts(state('dying', { daysLeft: 0 })), ['Last day'])
  assert.deepEqual(leftParts(state('nova', { novaAt: NOW })), ['Gone'])
})

test("how long a star in trouble has left, as Tonight's rows say it", () => {
  assert.equal(leftText(state('dying', { daysLeft: 2 })), '2 days left')
  assert.equal(leftText(state('dying', { daysLeft: 1 })), '1 day left')
  assert.equal(leftText(state('dying', { daysLeft: 0 })), 'Last day')
  assert.equal(leftText(state('giant', { daysLeft: 12 })), '12 days left')
  assert.equal(leftText(state('nova', { novaAt: NOW })), 'Gone')
})

test("a row's line: its constellation, and when it was last tested (said in full on the first row) or went supernova", () => {
  const dying = state('dying', { lastTested: NOW - 17 * DAY })
  assert.equal(needLine('CSC2032', dying, NOW, true), 'CSC2032, last tested 17 days ago')
  assert.equal(needLine('CSC2035', dying, NOW, false), 'CSC2035, 17 days ago')
  assert.equal(needLine('CSC2031', state('nova', { novaAt: NOW - HOUR }), NOW, true), 'CSC2031, went supernova today')
  assert.equal(needLine('CSC2031', state('giant', { lastTested: null }), NOW, false), 'CSC2031')
})

test('the supernova moment says when it was last tested and how it went', () => {
  const nova = state('nova', { novaAt: NOW - HOUR, lastTested: NOW - 21 * DAY, lastScore: { got: 3, total: 6 } })
  assert.equal(novaText(nova, NOW), "You last tested it 3 weeks ago and got 3 of 6. What's left of it will fade over the next few weeks unless you reignite it.")
  assert.equal(novaText({ ...nova, lastTested: NOW - 2 * HOUR }, NOW).slice(0, 40), 'You last tested it today and got 3 of 6.')
  assert.equal(novaText({ ...nova, lastScore: null }, NOW), "You last tested it 3 weeks ago. What's left of it will fade over the next few weeks unless you reignite it.")
  assert.equal(novaText({ ...nova, lastTested: null, lastScore: null }, NOW), "What's left of it will fade over the next few weeks unless you reignite it.")
})

test("the phone's hero frames the constellation of the star to do next", () => {
  const stars = [star(1, 'shining', { life: 0.9 }, 1), star(2, 'giant', { life: 0.3 }, 2), star(3, 'dying', { life: 0.1 }, 3)]
  assert.equal(urgentSubject(stars), 3)
  assert.equal(urgentSubject(stars.slice(0, 2)), 2)
  assert.equal(urgentSubject([star(1, 'shining', { life: 0.9 }, 4)]), 4)
  assert.equal(urgentSubject([]), null)
})

test("a constellation chip says how many of its stars need him, without a zero", () => {
  assert.equal(chipText([star(1, 'dying'), star(2, 'giant'), star(3, 'shining')]), '2 need you')
  assert.equal(chipText([star(1, 'nova'), star(2, 'shining')]), '1 needs you')
  assert.equal(chipText([star(1, 'shining'), star(2, 'remnant')]), 'Nothing needs you')
  assert.equal(chipText([]), 'No stars yet')
})

test("the supernova moment plays only for a star still lost: one reignited before a reload never gets it", () => {
  // A deferred minor of Task 5: reignited in another tab, the star stays in novaUnseen (its novaAt is kept) but shines.
  const at = (id, stage) => ({ id, star: { stage } })
  const home = { novaUnseen: [3, 2, 1], stars: [at(1, 'remnant'), at(2, 'nova'), at(3, 'shining')] }
  assert.equal(momentStar(null, home), 2, 'the newest unseen one that is still a supernova')
  assert.equal(momentStar(1, home), 1, 'one already open stays while it is still lost')
  assert.equal(momentStar(3, home), null, 'one reignited since closes')
  assert.equal(momentStar(null, { novaUnseen: [3], stars: [at(3, 'shining')] }), null)
})

test('cards kept in Blank from before say how many wait, and a send says how many went and how many are left', () => {
  assert.equal(waitingText(1), "1 card you made in Blank hasn't reached GetFlashed yet.")
  assert.equal(waitingText(60), "60 cards you made in Blank haven't reached GetFlashed yet.")
  assert.equal(waitingSentText(60, 0), '60 cards sent to GetFlashed.')
  assert.equal(waitingSentText(1, 3), '1 card sent to GetFlashed. 3 cards are still waiting.')
  assert.equal(waitingSentText(0, 1), 'No cards were sent. 1 card is still waiting.')
})
