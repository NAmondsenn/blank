// A star's own page and a new star (src/lib/topic.ts): the life chart's shape, what each sitting's row says, the points'
// words, the names a new star starts with and a PDF's failures as sentences. They run here with Node's type stripping,
// like test/sky.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  lifeChart, litBeforeWindow, lifeSaid, sittingWords, openSittingWords, missedText, pointText, missedPointText, canJoin, joinPoints,
  rangeLabel, starName, slidesName, noteName, uploadErrorText, NAME_MAX, POINTS_MAX, tooManyPoints, pointsText, pointsToRecall,
  eachHeading, eachRow, addEach, namesTaken, wentIn, EACH_MAX,
} from '../src/lib/topic.ts'
import { PdfReadError } from '../src/lib/pdf-error.ts'
import { ApiError, UNREACHABLE } from '../src/lib/api.ts'

process.env.TZ = 'Europe/London'
const DAY = 86_400_000
const NOW = new Date(2026, 11, 15, 18, 0).getTime() // Tuesday 15 December, 6pm
const FROM = NOW - 60 * DAY
const BOX = { width: 620, height: 200, top: 10, right: 20, bottom: 30, left: 0 }
const IN_W = 600
const IN_H = 160
const xOf = at => Math.round((((at - FROM) / (NOW - FROM)) * IN_W) * 10) / 10
const yOf = life => Math.round((10 + (1 - life) * IN_H) * 10) / 10

/** The path's points, as [x, y] pairs in order. */
const pathPoints = d => [...d.matchAll(/[ML]\s*(-?[\d.]+)[ ,](-?[\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])])

// ---------- the life chart ----------

test('the life line falls between sittings and goes straight up at each one', () => {
  const jump = NOW - 20 * DAY
  const points = [
    { at: FROM, life: 0.6 }, { at: FROM + DAY, life: 0.55 }, { at: jump, life: 0.3 }, { at: jump, life: 0.95 }, { at: NOW, life: 0.85 },
  ]
  const chart = lifeChart(points, { now: NOW, box: BOX, litBefore: true })
  const drawn = pathPoints(chart.line)
  assert.equal(drawn.length, 5)
  assert.deepEqual(drawn[0], [xOf(FROM), yOf(0.6)])
  // The jump: two points at the same x, the second higher.
  assert.deepEqual(drawn[2], [xOf(jump), yOf(0.3)])
  assert.deepEqual(drawn[3], [xOf(jump), yOf(0.95)])
  assert.ok(chart.line.startsWith('M'))
  assert.equal(chart.jumps.length, 1)
  assert.deepEqual(chart.jumps[0], { x: xOf(jump), y: yOf(0.95), first: false })
  assert.deepEqual(chart.now, { x: xOf(NOW), y: yOf(0.85) })
})

test('a star first lit inside the window starts its line at that sitting, marked as its first light', () => {
  const lit = NOW - 10 * DAY
  const points = [{ at: FROM, life: 0 }, { at: FROM + DAY, life: 0 }, { at: lit, life: 0 }, { at: lit, life: 1 }, { at: NOW, life: 0.8 }]
  const chart = lifeChart(points, { now: NOW, box: BOX, litBefore: false })
  const drawn = pathPoints(chart.line)
  assert.deepEqual(drawn, [[xOf(lit), yOf(1)], [xOf(NOW), yOf(0.8)]])
  assert.deepEqual(chart.jumps, [{ x: xOf(lit), y: yOf(1), first: true }])
})

test('a star lit before the window keeps its line from the left edge, even along the bottom after a supernova', () => {
  const points = [{ at: FROM, life: 0 }, { at: NOW - 30 * DAY, life: 0 }, { at: NOW, life: 0 }]
  const chart = lifeChart(points, { now: NOW, box: BOX, litBefore: true })
  assert.equal(pathPoints(chart.line).length, 3)
  assert.deepEqual(chart.jumps, [])
  assert.deepEqual(chart.now, { x: xOf(NOW), y: yOf(0) })
})

test('life is kept between 0 and 1 on the chart, and nothing to draw is an empty line', () => {
  const chart = lifeChart([{ at: FROM, life: 1.2 }, { at: NOW, life: -0.1 }], { now: NOW, box: BOX, litBefore: true })
  assert.deepEqual(pathPoints(chart.line), [[xOf(FROM), yOf(1)], [xOf(NOW), yOf(0)]])
  const none = lifeChart([], { now: NOW, box: BOX, litBefore: false })
  assert.equal(none.line, '')
  assert.equal(none.now, null)
  assert.deepEqual(none.jumps, [])
  // Never lit at all: every point is before a first light that never came.
  const dark = lifeChart([{ at: FROM, life: 0 }, { at: NOW, life: 0 }], { now: NOW, box: BOX, litBefore: false })
  assert.equal(dark.line, '')
})

test('the stage bands: four quiet quarters behind the line, shining at the top, each named', () => {
  const { bands } = lifeChart([], { now: NOW, box: BOX, litBefore: true })
  assert.deepEqual(bands.map(b => b.stage), ['shining', 'cooling', 'giant', 'dying'])
  assert.deepEqual(bands.map(b => b.label), ['Shining', 'Cooling', 'Red giant', 'Dying'])
  assert.deepEqual(bands.map(b => b.y), [10, 50, 90, 130])
  assert.ok(bands.every(b => b.h === 40))
})

test('the dates along the bottom: evenly spaced, the last one today', () => {
  const { ticks } = lifeChart([], { now: NOW, box: BOX, litBefore: true, ticks: 5 })
  assert.deepEqual(ticks.map(t => t.label), ['16 Oct', '31 Oct', '15 Nov', '30 Nov', 'Today'])
  assert.deepEqual(ticks.map(t => t.x), [0, 150, 300, 450, 600])
  assert.deepEqual(lifeChart([], { now: NOW, box: BOX, litBefore: true, ticks: 3 }).ticks.map(t => t.label), ['16 Oct', '15 Nov', 'Today'])
})

test('a star was lit before the window when it has more sittings that counted than jumps on its line', () => {
  const jump = NOW - 20 * DAY
  const line = [{ at: FROM, life: 0 }, { at: jump, life: 0 }, { at: jump, life: 1 }, { at: NOW, life: 0.8 }]
  assert.equal(litBeforeWindow(line, 1), false)
  assert.equal(litBeforeWindow(line, 2), true)
  assert.equal(litBeforeWindow([{ at: FROM, life: 0.4 }, { at: NOW, life: 0.2 }], 1), true)
  assert.equal(litBeforeWindow([{ at: FROM, life: 0 }, { at: NOW, life: 0 }], 0), false)
})

// ---------- sittings ----------

const round = (n, kind, got, total) => ({ n, kind, mode: 'typed', got, total })
const sitting = (over = {}) => ({ id: 1, started: new Date(2026, 11, 15, 18, 0).getTime(), seconds: 2880, target: null, cold: 0.75, memory: true, best: 1, rounds: [], ...over })

test("a sitting's row: its day, its first full round from memory, its best, how many rounds and how long", () => {
  const s = sitting({ rounds: [round(1, 'full', 3, 4), round(2, 'missed', 1, 1), round(3, 'full', 4, 4)] })
  assert.deepEqual(sittingWords(s), { date: 'Tue 15 Dec', memory: '3 of 4', best: '4 of 4', rounds: '3', time: '48m' })
  assert.deepEqual([sittingWords({ ...s, memory: false }).memory, sittingWords({ ...s, memory: false }).best], [null, '4 of 4'], 'read first')
})

test('a sitting row says halves as a half, and the best is the best full round wherever it came', () => {
  const s = sitting({ rounds: [round(1, 'full', 2.5, 6), round(2, 'full', 5.5, 6), round(3, 'full', 4, 6)] })
  const words = sittingWords(s)
  assert.equal(words.memory, '2½ of 6')
  assert.equal(words.best, '5½ of 6')
})

test('a sitting of hint rounds only has no scores', () => {
  const words = sittingWords(sitting({ cold: null, memory: false, best: null, seconds: 20, rounds: [round(1, 'hints', 3, 4)] }))
  assert.equal(words.memory, null)
  assert.equal(words.best, null)
  assert.equal(words.time, 'Under 1m')
  assert.equal(words.rounds, '1')
})

test('a sitting still open: under way, its rounds so far and its clock, no score', () => {
  const open = { id: 9, started: new Date(2026, 11, 14, 9, 0).getTime(), target: null, elapsed: 4500, tidal: 'off', rounds: [{ ...round(1, 'full', 3, 4), results: {} }] }
  assert.deepEqual(openSittingWords(open), { date: 'Mon 14 Dec', rounds: '1', time: '1h 15m' })
  assert.deepEqual(openSittingWords({ ...open, rounds: [], elapsed: 0 }), { date: 'Mon 14 Dec', rounds: '0', time: 'Under 1m' })
})

// ---------- points ----------

test('two whole slides under one heading say which slide each is', () => {
  const a = { id: 's3', kind: 'whole', text: 'Example', heading: 'Example', slide: 3 }
  const b = { id: 's4', kind: 'whole', text: 'Example', heading: 'Example', slide: 4 }
  assert.deepEqual([pointText(a), pointText(b)], ['Whole slide 4', 'Whole slide 5'])
  assert.deepEqual([missedPointText(a), missedPointText(b)], ['Example, whole slide 4', 'Example, whole slide 5'])
})

test('tidying joins a point only with the next one under the same heading', () => {
  const pts = [
    { id: 'a', kind: 'text', text: 'Relax every edge', heading: 'Bellman-Ford' },
    { id: 'b', kind: 'text', text: 'V - 1 times.', heading: 'Bellman-Ford' },
    { id: 'c', kind: 'text', text: 'Greedy by distance.', heading: 'Dijkstra' },
    { id: 'd', kind: 'whole', text: 'A worked example', heading: 'Dijkstra', slide: 4 },
  ]
  assert.equal(canJoin(pts, 0), true)
  assert.equal(canJoin(pts, 1), false, 'not across a heading')
  assert.equal(canJoin(pts, 2), false, 'not with a whole slide')
  assert.equal(canJoin(pts, 3), false, 'nothing after the last')
  const joined = joinPoints(pts, 0)
  assert.deepEqual(joined.map(p => p.id), ['a', 'c', 'd'])
  assert.equal(joined[0].text, 'Relax every edge V - 1 times.')
  assert.equal(joined[0].heading, 'Bellman-Ford')
  assert.equal(joinPoints(pts, 1), pts, 'refused: the list as it was')
})

test("the chart's sentence for a screen reader, with each stage's article", () => {
  assert.equal(lifeSaid(false, 0, 'new'), 'Its life over the last 60 days: not lit yet.')
  assert.equal(lifeSaid(true, 1, 'shining'), 'Its life over the last 60 days: 1 sitting counted, and it is shining now.')
  assert.equal(lifeSaid(true, 3, 'cooling'), 'Its life over the last 60 days: 3 sittings counted, and it is cooling now.')
  assert.equal(lifeSaid(true, 2, 'giant'), 'Its life over the last 60 days: 2 sittings counted, and it is a red giant now.')
  assert.equal(lifeSaid(true, 4, 'dying'), 'Its life over the last 60 days: 4 sittings counted, and it is dying now.')
  assert.equal(lifeSaid(true, 0, 'nova'), 'Its life over the last 60 days: 0 sittings counted, and it is a supernova now.')
  assert.equal(lifeSaid(true, 1, 'remnant'), 'Its life over the last 60 days: 1 sitting counted, and it is a remnant now.')
})

test('how often a point was missed: whole rounds, a half rounded', () => {
  assert.equal(missedText({ missed: 3, seen: 5 }), '3 of 5 rounds')
  assert.equal(missedText({ missed: 2.5, seen: 4 }), '3 of 4 rounds')
  assert.equal(missedText({ missed: 1, seen: 1 }), '1 of 1 round')
})

test("a point's words: its text, a whole slide, a picture", () => {
  assert.equal(pointText({ id: 'a', kind: 'text', text: 'Relax every edge V - 1 times', heading: 'Bellman-Ford' }), 'Relax every edge V - 1 times')
  assert.equal(pointText({ id: 'b', kind: 'whole', text: 'A worked example', heading: 'A worked example', slide: 3 }), 'Whole slide 4')
  assert.equal(pointText({ id: 'c', kind: 'whole', text: 'The handshake', heading: 'TCP', image: '/demo/handshake.svg' }), 'Picture: The handshake')
  assert.equal(pointText({ id: 'd', kind: 'whole', text: '', heading: 'TCP', image: '/x.png' }), 'A picture')
  // Out of its heading's group, as the most missed list shows it.
  assert.equal(missedPointText({ id: 'b', kind: 'whole', text: 'x', heading: 'A worked example', slide: 3 }), 'A worked example, whole slide 4')
  assert.equal(missedPointText({ id: 'a', kind: 'text', text: 'Relax every edge', heading: 'Bellman-Ford' }), 'Relax every edge')
  assert.equal(missedPointText({ id: 'c', kind: 'whole', text: 'The handshake', heading: 'TCP', image: '/x.png' }), 'Picture: The handshake')
})

// ---------- a new star's name ----------

test('slides as ranges: "1–3, 5, 7–9"', () => {
  assert.equal(rangeLabel([0, 1, 2, 4, 6, 7, 8]), '1–3, 5, 7–9')
  assert.equal(rangeLabel([3]), '4')
  assert.equal(rangeLabel([0, 2]), '1, 3')
  assert.equal(rangeLabel([]), '')
})

test("a new star's name fits the 120 characters a name may have, cut at a word with an ellipsis", () => {
  assert.equal(NAME_MAX, 120)
  assert.equal(starName('  Bellman-Ford  '), 'Bellman-Ford')
  const long = 'Lecture '.repeat(20).trim() // 159 characters
  const cut = starName(long)
  assert.ok(cut.length <= 120, `${cut.length} characters`)
  assert.ok(cut.endsWith('…'))
  assert.ok(!cut.endsWith(' …'))
  assert.ok(long.startsWith(cut.slice(0, -1)))
  // One long word is cut where it must be.
  assert.equal(starName('x'.repeat(200)).length, 120)
})

test('a name from slides says which ones, and one from a note drops its week', () => {
  assert.equal(slidesName('Week 7 MST', [0, 1, 2, 5]), 'Week 7 MST, slides 1–3, 6')
  assert.equal(slidesName('Week 7 MST', []), 'Week 7 MST')
  assert.equal(slidesName('Week 7 MST', [4]), 'Week 7 MST, slide 5')
  assert.ok(slidesName('A very long lecture title '.repeat(6), [0, 2, 4, 6, 8, 10]).length <= 120)
  assert.equal(noteName('Week 3: Divide and conquer', null), 'Divide and conquer')
  assert.equal(noteName('Week 3: Divide and conquer', ['Merge sort']), 'Merge sort')
  assert.equal(noteName('Week 3: Divide and conquer', ['Merge sort', 'Quicksort']), 'Divide and conquer')
})

// ---------- a PDF's failures ----------

test("a PDF's failures read as sentences, never pdf.js's or the browser's own words", () => {
  assert.equal(uploadErrorText(new ApiError(507, "There isn't room for this. Remove a PDF to make room.")), "There isn't room for this. Remove a PDF to make room.")
  assert.equal(uploadErrorText(new ApiError(0, UNREACHABLE)), UNREACHABLE)
  assert.equal(uploadErrorText(new PdfReadError('That PDF is locked with a password.')), 'That PDF is locked with a password.')
  assert.equal(uploadErrorText(new Error('Invalid PDF structure.')), "That PDF couldn't be read. Try saving it again as a PDF.")
  assert.equal(uploadErrorText(new TypeError('Failed to fetch')), "That PDF couldn't be read. Try saving it again as a PDF.")
  assert.equal(uploadErrorText('nonsense'), "That PDF couldn't be read. Try saving it again as a PDF.")
})

test("a new star stops at the server's 2,000 points with a plain line, and never sends more", () => {
  // The page holds Continue (and Add the star) back past the cap, so the server's sentence is never needed.
  assert.equal(POINTS_MAX, 2000)
  assert.equal(tooManyPoints(1), '')
  assert.equal(tooManyPoints(2000), '')
  assert.equal(tooManyPoints(2001), 'A topic can have up to 2,000 points. Pick fewer to go on.')
})

test("naming a star says how many points it has, with a thousands separator as the cap's own line has", () => {
  // One formatter for every count beside that line: NameIt's, NotePicker's Continue and PdfPicker's summary.
  assert.deepEqual([pointsText(0), pointsText(1), pointsText(999), pointsText(2345)], ['0 points', '1 point', '999 points', '2,345 points'])
  assert.equal(pointsToRecall(1), '1 point to recall.')
  assert.equal(pointsToRecall(12), '12 points to recall.')
  assert.equal(pointsToRecall(2345), '2,345 points to recall.')
})

// ---------- a topic for each heading ----------

const NOTE = {
  id: 7,
  title: 'Week 3: Cross-site scripting',
  blocks: [
    { type: 'bullet', depth: 0, text: 'Input reaches the page unescaped.' },
    { type: 'heading', level: 2, text: 'Stored  XSS' },
    { type: 'bullet', depth: 0, text: 'The script is saved on the server.' },
    { type: 'bullet', depth: 0, text: 'It runs for every visitor.' },
    { type: 'heading', level: 2, text: 'Defences' },
    { type: 'bullet', depth: 0, text: 'Escape output.' },
  ],
}

test('a topic for each heading is named after it, and what comes before the first after the note', () => {
  assert.deepEqual(eachHeading(NOTE, null).map(t => [t.name, t.start, t.selection, t.points.map(p => p.id)]), [
    ['Cross-site scripting', true, { note: 7, sections: null, without: ['Stored  XSS', 'Defences'] }, ['b0']],
    ['Stored XSS', false, { note: 7, sections: ['Stored  XSS'] }, ['b2', 'b3']],
    ['Defences', false, { note: 7, sections: ['Defences'] }, ['b5']],
  ])
  assert.deepEqual(eachHeading(NOTE, ['Defences']).map(t => t.name), ['Defences'])
  const long = eachHeading({ ...NOTE, blocks: [{ type: 'heading', level: 1, text: 'word '.repeat(60) }, NOTE.blocks[0]] }, null)
  assert.ok(long[0].name.length <= NAME_MAX)
})

const none = namesTaken([])
const topic = (name, points = 3, more = {}) => ({ name, start: false, selection: null, points: Array.from({ length: points }, (_, i) => ({ id: `p${i}` })), on: null, ...more })

test("a topic by a name the subject has already isn't added unless ticked, and its row says why", () => {
  const taken = namesTaken(['stored xss', 'Heaps'])
  assert.deepEqual(eachRow(topic('Stored  XSS'), taken), { on: false, can: true, says: '3 points. You already have a topic with this name.' })
  assert.deepEqual(eachRow(topic('Stored XSS', 3, { on: true }), taken).on, true)
  assert.deepEqual(eachRow(topic('Defences', 1), taken), { on: true, can: true, says: '1 point' })
  assert.deepEqual(eachRow(topic('Defences', 1, { on: false }), taken).on, false)
  assert.equal(eachRow(topic('XSS', 9, { start: true }), taken).says, '9 points from before the first heading')
})

test('a topic with no name says so while it is ticked, and one of too many points can never be', () => {
  assert.deepEqual(eachRow(topic('  '), none), { on: true, can: true, says: '3 points. It needs a name.' })
  assert.equal(eachRow(topic('', 3, { on: false }), none).says, '3 points')
  assert.deepEqual(eachRow(topic('Everything', 2001, { on: true }), none), { on: false, can: false, says: '2,001 points. A topic can have up to 2,000.' })
})

test('the button counts what it will add, and waits for a tick, a name and no more than the most at once', () => {
  assert.deepEqual(addEach([topic('A'), topic('B'), topic('C', 3, { on: false })], none), { count: 2, ready: true, label: 'Add 2 topics', says: '' })
  assert.deepEqual(addEach([topic('A'), topic('B')], namesTaken(['b'])), { count: 1, ready: true, label: 'Add 1 topic', says: '' })
  assert.deepEqual(addEach([topic('A', 3, { on: false })], none), { count: 0, ready: false, label: 'Add the topics', says: '' })
  assert.equal(addEach([topic('A'), topic(' ')], none).ready, false)
  assert.equal(addEach([topic('A'), topic(' ', 3, { on: false })], none).ready, true)
  const most = Array.from({ length: EACH_MAX }, (_, i) => topic(`T${i}`))
  assert.equal(addEach(most, none).ready, true)
  assert.deepEqual(addEach([...most, topic('One more')], none), {
    count: 101, ready: false, label: 'Add 101 topics', says: 'You can add up to 100 topics at once. Untick some to go on.',
  })
})

test('topics sent with no reply went in when the subject has every name that was new to it', () => {
  const had = namesTaken(['Heaps'])
  const now = (...names) => namesTaken(['Heaps', ...names])
  assert.equal(wentIn(['Stored  XSS', 'Defences'], had, now('stored xss', 'Defences')), true)
  assert.equal(wentIn(['Stored XSS', 'Defences'], had, now()), false)
  assert.equal(wentIn(['Stored XSS', 'Defences'], had, now('Defences')), false, 'they go in together, so that one was made elsewhere')
  assert.equal(wentIn(['Heaps', 'Defences'], had, now('Defences')), true)
  assert.equal(wentIn(['Heaps'], had, now()), false, 'a name the subject had already says nothing')
})
