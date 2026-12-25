// A sitting's pure helpers (src/lib/sitting.ts): marking with stars, the rounds and go until, the activity the page
// sends, the heal moment's words and the blank's plan; and how the page's calls word a failure (src/lib/api.ts). They
// run here with Node's type stripping, like test/tonight.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PING_EVERY_MS, PRESENT_MS, BLANK_MS, SPECK_MS, TARGETS, marksText, marksSpoken, litText, litSpoken, nextMark, markOfKey, markRange,
  gotOf, roundLabel, missedIn, reached, firstReached, bestFull, stillMissed, resultLine, goalLine, shouldPing, owesPing,
  presentOnStep, countdown, scoreStage, wordCount, endText, roundChip, healWords, speckPlan, stripPlan, roundInProgress, sittingKeys,
  roundKey, draftKey, blankKeys, offeredCards, draftsCover, offerText, CARDS_AT_ONCE, sittingArrival,
} from '../src/lib/sitting.ts'
import { api, ApiError, UNREACHABLE, WENT_WRONG, errorCount, errorText } from '../src/lib/api.ts'

process.env.TZ = 'Europe/London'
const DAY = 86_400_000
const NOW = new Date(2026, 11, 15, 18, 0).getTime()

const round = (n, kind, results) => {
  const marks = Object.values(results)
  return { n, kind, mode: 'typed', got: marks.reduce((a, b) => a + b, 0), total: marks.length, results }
}

// ---------- numbers ----------

test('marks as words: whole numbers, and halves as ½; said aloud as "and a half"', () => {
  assert.equal(marksText(3), '3')
  assert.equal(marksText(0), '0')
  assert.equal(marksText(2.5), '2½')
  assert.equal(marksText(0.5), '½')
  assert.equal(marksSpoken(2.5), '2 and a half')
  assert.equal(marksSpoken(0.5), 'a half')
  assert.equal(marksSpoken(4), '4')
  assert.equal(litText(3, 6), '3 of 6 lit')
  assert.equal(litText(2.5, 6), '2½ of 6 lit')
  assert.equal(litText(0, 6), '0 of 6 lit')
  assert.equal(litSpoken(2.5, 6), '2 and a half of 6 lit')
})

// ---------- marking ----------

test('a tap lights a point and a second dims it; a whole slide goes lit, half lit, dim', () => {
  assert.equal(nextMark('text', 0), 1)
  assert.equal(nextMark('text', 1), 0)
  assert.equal(nextMark('whole', 0), 1)
  assert.equal(nextMark('whole', 1), 0.5)
  assert.equal(nextMark('whole', 0.5), 0)
})

test('keys mark the point in focus: G lights it, M dims it, P half lights a whole slide only', () => {
  assert.equal(markOfKey('g', 'text'), 1)
  assert.equal(markOfKey('G', 'whole'), 1)
  assert.equal(markOfKey('m', 'text'), 0)
  assert.equal(markOfKey('p', 'whole'), 0.5)
  assert.equal(markOfKey('p', 'text'), null)
  assert.equal(markOfKey('x', 'text'), null)
  assert.equal(markOfKey(' ', 'text'), null, 'Space is the button\'s own click')
})

test('a shift-click marks the run from the last point marked to this one, either way, with its mark', () => {
  const ids = ['a', 'b', 'c', 'd', 'e']
  const kinds = { a: 'text', b: 'text', c: 'whole', d: 'text', e: 'text' }
  const marks = { a: 1, b: 0, c: 0, d: 0, e: 1 }
  assert.deepEqual(markRange(ids, kinds, marks, 'a', 'd', 1), { a: 1, b: 1, c: 1, d: 1, e: 1 })
  assert.deepEqual(markRange(ids, kinds, marks, 'e', 'b', 0), { a: 1, b: 0, c: 0, d: 0, e: 0 })
  // Half lit fits a whole slide only: a run of it leaves text points as they were.
  assert.deepEqual(markRange(ids, kinds, { ...marks, b: 1 }, 'a', 'd', 0.5), { a: 1, b: 1, c: 0.5, d: 0, e: 1 })
  // With no point marked before (or one gone), only this one.
  assert.deepEqual(markRange(ids, kinds, marks, 'zz', 'c', 1), { a: 1, b: 0, c: 1, d: 0, e: 1 })
  assert.deepEqual(marks, { a: 1, b: 0, c: 0, d: 0, e: 1 }, 'the marks it was given are left as they were')
  assert.equal(gotOf({ a: 1, b: 0.5, c: 0 }), 1.5)
  assert.equal(gotOf({}), 0)
})

// ---------- rounds and go until ----------

test("a round's name in the bar: its number, with hints, or the missed points", () => {
  assert.equal(roundLabel('full', 2), 'Round 2')
  assert.equal(roundLabel('hints', 3), 'Round 3 with hints')
  assert.equal(roundLabel('missed', 4), 'Missed points')
})

test('go until: reached by a full round at or over the target; hints and missed rounds never reach it', () => {
  const r1 = round(1, 'full', { a: 1, b: 0, c: 0, d: 1 })
  const r2 = round(2, 'hints', { a: 1, b: 1, c: 1, d: 1 })
  const r3 = round(3, 'missed', { b: 1, c: 1 })
  const r4 = round(4, 'full', { a: 1, b: 1, c: 1, d: 0.5 })
  assert.deepEqual(missedIn(r1), ['b', 'c'])
  assert.deepEqual(missedIn(r4), ['d'])
  assert.equal(bestFull([]), null)
  assert.equal(bestFull([r2, r3]), null)
  assert.equal(bestFull([r1, r2, r3, r4]), 0.875)
  assert.equal(reached([r1, r2, r3], 80), false)
  assert.equal(reached([r1, r2, r3, r4], 80), true)
  assert.equal(reached([r1, r2, r3, r4], 90), false)
  assert.equal(reached([r1, r4], null), false)
  assert.equal(firstReached([r1, r2, r3, r4], 80), true)
  assert.equal(firstReached([r1, r4, round(5, 'full', { a: 1, b: 1, c: 1, d: 1 })], 80), false, 'reached before')
  assert.equal(firstReached([r1, r2], 50), false, 'a hint round never reaches it')
  assert.equal(firstReached([r1], 50), true)
  assert.equal(firstReached([r1], null), false)
  assert.deepEqual(TARGETS, [null, 70, 80, 90, 100])
})

test("a score shows in the colour of the stage a full round at it leaves the star in, as the star model has it", () => {
  // An edge belongs to the band below, as in the star model, so 1 of 4 shows the stage the star will stay in.
  assert.equal(scoreStage(1), 'shining')
  assert.equal(scoreStage(0.76), 'shining')
  assert.equal(scoreStage(0.75), 'cooling')
  assert.equal(scoreStage(0.51), 'cooling')
  assert.equal(scoreStage(0.5), 'giant')
  assert.equal(scoreStage(0.26), 'giant')
  assert.equal(scoreStage(0.25), 'dying')
  assert.equal(scoreStage(0.1), 'dying')
  assert.equal(scoreStage(0), 'dying')
})

test("what a round's result says under its score", () => {
  const full = round(1, 'full', { a: 1, b: 0, c: 0 })
  assert.equal(resultLine(full, [full], null, 2), '2 points to go.')
  assert.equal(resultLine(full, [full], null, 1), '1 point to go.')
  const clean = round(2, 'full', { a: 1, b: 1, c: 1 })
  assert.equal(resultLine(clean, [full, clean], null, 0), 'Everything. Clean sweep.')
  assert.equal(resultLine(clean, [full, clean], 90, 0), 'You reached 90% in 2 rounds.')
  assert.equal(resultLine(full, [full], 30, 2), 'You reached 30% in 1 round.')
  const missed = round(2, 'missed', { b: 1, c: 0 })
  assert.equal(resultLine(missed, [full, missed], null, 1), 'Of the points you missed last time.')
  const hints = round(2, 'hints', { a: 1, b: 1, c: 0 })
  assert.equal(resultLine(hints, [full, hints], null, 1), "With the headings in front of you. Hint rounds don't change the star.")
})

test('the finished sitting says how go until went: reached in how many full rounds, or not this time', () => {
  const low = round(1, 'full', { a: 1, b: 0 })
  const hint = round(2, 'hints', { a: 1, b: 1 })
  const high = round(3, 'full', { a: 1, b: 1 })
  assert.equal(goalLine([low, hint, high], 90), 'You reached 90% in 2 rounds.')
  assert.equal(goalLine([high], 100), 'You reached 100% in 1 round.')
  assert.equal(goalLine([low, hint], 90), "You didn't reach 90% this time.")
  assert.equal(goalLine([low, high, round(4, 'full', { a: 0, b: 0 })], 90), 'You reached 90% in 2 rounds.', 'counted to the round that reached it')
  assert.equal(goalLine([low], null), '')
})

test('points still missed: missed in the last round that marked them, text points only', () => {
  const points = [
    { id: 'a', kind: 'text', heading: 'H', text: 'one' },
    { id: 'b', kind: 'text', heading: 'H', text: 'two' },
    { id: 'c', kind: 'whole', heading: 'H', text: 'Picture' },
    { id: 'd', kind: 'text', heading: 'H', text: 'four' },
  ]
  const r1 = round(1, 'full', { a: 0, b: 0, c: 0, d: 1 })
  const r2 = round(2, 'missed', { a: 1, b: 0.5, c: 0 })
  assert.deepEqual(stillMissed(points, [r1, r2]).map(p => p.id), ['b'])
  assert.deepEqual(stillMissed(points, [r1]).map(p => p.id), ['a', 'b'])
  assert.deepEqual(stillMissed(points, []), [])
})

test('the cards drafted are offered while a point they cover is still missed, each with an id of its own that stays', () => {
  const card = (front, ...points) => ({ front, back: `${front}!`, points })
  const drafts = { asked: ['a', 'b', 'c', 'd'], cards: [card('A', 'a'), card('B and C', 'b', 'c'), card('D', 'd')], by: 'ai', said: '', again: false }
  const missed = (...ids) => ids.map(id => ({ id }))
  assert.deepEqual(offeredCards(drafts, missed('a', 'b', 'c', 'd')), [
    { id: '0', on: true, front: 'A', back: 'A!' }, { id: '1', on: true, front: 'B and C', back: 'B and C!' }, { id: '2', on: true, front: 'D', back: 'D!' },
  ])
  // A round on the missed points lit a and b: what is left keeps its id, so its edits stay its own.
  assert.deepEqual(offeredCards(drafts, missed('c', 'd')).map(c => [c.id, c.front]), [['1', 'B and C'], ['2', 'D']])
  assert.deepEqual(offeredCards(drafts, []), [])
})

test('drafts do until a round misses a point they were not asked about', () => {
  const drafts = { asked: ['a', 'b'], cards: [], by: 'ai', said: '', again: false }
  assert.equal(draftsCover(null, [{ id: 'a' }]), false, 'none yet')
  assert.equal(draftsCover(drafts, [{ id: 'a' }, { id: 'b' }]), true)
  assert.equal(draftsCover(drafts, [{ id: 'b' }]), true, 'fewer missed now')
  assert.equal(draftsCover(drafts, [{ id: 'b' }, { id: 'c' }]), false)
})

test('the offer says how many missed points it is for, at most the 200 that can be asked about and sent at once', () => {
  assert.equal(CARDS_AT_ONCE, 200)
  assert.equal(offerText(1), 'Turn 1 missed point into GetFlashed cards')
  assert.equal(offerText(7), 'Turn 7 missed points into GetFlashed cards')
  assert.equal(offerText(200), 'Turn 200 missed points into GetFlashed cards')
  assert.equal(offerText(201), 'Turn the first 200 missed points into GetFlashed cards')
})

test('the end confirmation says what is saved', () => {
  assert.equal(endText(0), 'Nothing has been marked yet, so nothing is saved.')
  assert.equal(endText(1), "1 round is saved. This round's attempt isn't.")
  assert.equal(endText(3), "3 rounds are saved. This round's attempt isn't.")
})

// ---------- the clock and Tidal ----------

test('activity goes at most once a minute, and only when someone was there in that minute', () => {
  assert.equal(PING_EVERY_MS, 60_000)
  const lastPing = NOW - 61_000
  const typing = { lastPing, steadySince: null }
  assert.equal(shouldPing({ ...typing, now: NOW, lastInput: NOW - 5_000 }), true)
  assert.equal(shouldPing({ ...typing, now: NOW, lastPing: NOW - 30_000, lastInput: NOW - 5_000 }), false, 'not yet a minute')
  assert.equal(shouldPing({ ...typing, now: NOW, lastInput: NOW - 90_000 }), false, 'nobody since the last one')
})

test('reading and paper writing count as someone there, input or not, for 3 hours after the step began or the last touch', () => {
  assert.equal(PRESENT_MS, 3 * 60 * 60_000)
  const began = NOW - 2 * 60 * 60_000
  const quiet = { now: NOW, lastPing: NOW - 61_000, lastInput: began - 60_000, steadySince: began }
  assert.equal(shouldPing(quiet), true, 'nothing touched for two hours on paper: still once a minute')
  assert.equal(shouldPing({ ...quiet, lastPing: NOW - 59_000 }), false, 'and never more often')
  // The 3 hours run from the step's start, or from the last touch when that is later.
  const edge = began + PRESENT_MS
  assert.equal(presentOnStep({ ...quiet, now: edge }), true, 'at 3 hours exactly')
  assert.equal(presentOnStep({ ...quiet, now: edge + 1 }), false, 'past them the page goes quiet')
  assert.equal(shouldPing({ ...quiet, now: edge + 1, lastPing: edge - 61_000 }), false)
  const touched = { ...quiet, lastInput: began + 60 * 60_000 }
  assert.equal(presentOnStep({ ...touched, now: edge + 1 }), true, 'a touch an hour in moves them on')
  assert.equal(presentOnStep({ ...touched, now: touched.lastInput + PRESENT_MS + 1 }), false)
  // Off the step, only input counts.
  assert.equal(presentOnStep({ ...quiet, steadySince: null }), false)
  assert.equal(shouldPing({ ...quiet, steadySince: null }), false)
})

test('as the page is hidden it owes the ping this minute would send, however soon after the last', () => {
  const at = { now: NOW, lastPing: NOW - 10_000 }
  assert.equal(owesPing({ ...at, lastInput: NOW - 5_000, steadySince: null }), true, 'typed something since the last')
  assert.equal(owesPing({ ...at, lastInput: NOW - 20_000, steadySince: null }), false, 'nothing since the last')
  assert.equal(owesPing({ ...at, lastInput: NOW - 20_000, steadySince: NOW - 60_000 }), true, 'on paper')
  assert.equal(owesPing({ ...at, lastInput: NOW - PRESENT_MS - 20_000, steadySince: NOW - PRESENT_MS - 60_000 }), false, 'on paper, past the 3 hours')
})

test("what the browser keeps for a sitting: its round in progress and every round's draft, by the account and the sitting's number", () => {
  assert.equal(roundKey('sample-3', 5), 'blank:round:sample-3:5')
  assert.equal(draftKey('sample-3', 5, 2), 'blank:draft:sample-3:5:2')
  const me = 'a1b2c3d4-0000-4000-8000-000000000001'
  const keys = [roundKey(me, 5), draftKey(me, 5, 1), draftKey(me, 5, 12), draftKey(me, 55, 1), roundKey(me, 55), roundKey(me, 15),
    roundKey('sample-9', 5), draftKey('sample-9', 5, 1), 'theme', 'blank:draft:5:1', 'blank:round:5']
  assert.deepEqual(sittingKeys(me, 5, keys), [roundKey(me, 5), draftKey(me, 5, 1), draftKey(me, 5, 12)])
  assert.deepEqual(sittingKeys(me, 55, keys), [draftKey(me, 55, 1), roundKey(me, 55)])
  assert.deepEqual(sittingKeys(me, 7, keys), [])
  assert.deepEqual(sittingKeys('sample-9', 5, keys), [roundKey('sample-9', 5), draftKey('sample-9', 5, 1)], "another account's are its own")
  // Signing out clears everything Blank keeps, any account's and the old unkeyed ones, and nothing else.
  assert.deepEqual(blankKeys(keys), keys.filter(k => k !== 'theme'))
})

test('a countdown on screen: what is left, and over at zero (the clock keeps going)', () => {
  const start = NOW
  assert.deepEqual(countdown(null, start, NOW + 5_000), { left: null, over: false, share: 0 })
  assert.deepEqual(countdown(5, start, NOW + 60_000), { left: 240, over: false, share: 0.8 })
  assert.deepEqual(countdown(5, start, NOW + 300_000), { left: 0, over: true, share: 0 })
  assert.deepEqual(countdown(5, start, NOW + 400_000), { left: 0, over: true, share: 0 })
  assert.equal(wordCount('  Relax every   edge\nV - 1 times '), 7)
  assert.equal(wordCount('   '), 0)
})

// ---------- the heal moment ----------

const NOT_LIT = { stage: 'new', life: 0, lifeDays: null, daysLeft: null, novaAt: null, fade: 0, lastTested: null, lastScore: null, brightFor: null }
const star = (stage, over = {}) => ({ ...NOT_LIT, stage, lifeDays: 20, lastTested: NOW, ...over })
const end = (before, after, over = {}) => ({
  before, after, healed: false, firstLight: false, seconds: 660, next: null, tidal: 'off',
  rounds: [{ n: 1, kind: 'full', mode: 'typed', got: 2, total: 4 }, { n: 2, kind: 'full', mode: 'typed', got: 4, total: 4 }],
  ...over,
})

test('healed back to shining: the burst, "Shining again", and how long it should stay bright', () => {
  const w = healWords(end(star('dying', { life: 0.1 }), star('shining', { life: 1, brightFor: 21, lastScore: { got: 4, total: 4 } }), { healed: true }), NOW)
  assert.deepEqual(w, { art: 'burst', stage: 'shining', tag: 'Shining again', rest: 'is healed', got: 4, total: 4, next: 'It should stay bright for about 3 weeks.' })
  const day = healWords(end(star('giant'), star('shining', { brightFor: 1.2, lastScore: { got: 3, total: 3 } }), { healed: true }), NOW)
  assert.equal(day.next, 'It should stay bright for about a day.')
  const days = healWords(end(star('remnant'), star('shining', { brightFor: 6, lastScore: { got: 5, total: 5 } }), { healed: true }), NOW)
  assert.equal(days.next, 'It should stay bright for about 6 days.')
})

test('healed to cooling: "Cooling", brighter, and a full score brings it back to shining', () => {
  const w = healWords(end(star('giant', { life: 0.3 }), star('cooling', { life: 0.75 - 0.01, lastScore: { got: 3, total: 4 } }), { healed: true }), NOW)
  assert.deepEqual(w, { art: 'burst', stage: 'cooling', tag: 'Cooling', rest: 'is brighter', got: 3, total: 4, next: 'A full score brings it back to shining.' })
})

test('first light: dust to star, "Lit", shining or lit', () => {
  const shining = healWords(end(NOT_LIT, star('shining', { brightFor: 4, lastScore: { got: 4, total: 4 } }), { firstLight: true }), NOW)
  assert.deepEqual(shining, { art: 'light', stage: 'shining', tag: 'Lit', rest: 'is shining', got: 4, total: 4, next: 'It should stay bright for about 4 days.' })
  const cooling = healWords(end(NOT_LIT, star('cooling', { lastScore: { got: 3, total: 5 } }), { firstLight: true }), NOW)
  assert.deepEqual([cooling.art, cooling.tag, cooling.rest, cooling.next], ['light', 'Lit', 'is lit', 'A full score makes it shine.'])
  const dim = healWords(end(NOT_LIT, star('giant', { daysLeft: 3, lastScore: { got: 2, total: 5 } }), { firstLight: true }), NOW)
  assert.deepEqual([dim.art, dim.tag, dim.rest, dim.next], ['light', 'Lit', 'is lit', 'It goes supernova in 3 days.'])
})

test('still in trouble: no burst, the star steadies, and it needs another go', () => {
  const w = healWords(end(star('dying', { life: 0.05 }), star('dying', { life: 0.2, daysLeft: 4, lastScore: { got: 1, total: 4 } })), NOW)
  assert.deepEqual(w, { art: 'steady', stage: 'dying', tag: 'Dying', rest: 'needs another go', got: 1, total: 4, next: 'It goes supernova in 4 days.' })
  const giant = healWords(end(star('dying'), star('giant', { daysLeft: 0, lastScore: { got: 2, total: 4 } })), NOW)
  assert.deepEqual([giant.art, giant.tag, giant.next], ['steady', 'Red giant', 'It goes supernova today.'])
  // Nothing remembered: the star goes at once, and the first sitting can't light it either.
  const lost = healWords(end(NOT_LIT, star('nova', { life: 0, novaAt: NOW, lastScore: { got: 0, total: 4 } }), { firstLight: true }), NOW)
  assert.deepEqual([lost.art, lost.tag, lost.rest, lost.next], ['steady', 'Supernova', 'needs another go', 'Read it again and have another go.'])
})

test('a star already lit: brighter when it is, shining when it shines, else cooling', () => {
  const up = healWords(end(star('cooling', { life: 0.55 }), star('cooling', { life: 0.7, lastScore: { got: 3, total: 4 } })), NOW)
  assert.deepEqual([up.art, up.tag, up.rest, up.next], ['glow', 'Cooling', 'is brighter', 'A full score brings it back to shining.'])
  const down = healWords(end(star('shining', { life: 0.8 }), star('cooling', { life: 0.6, lastScore: { got: 3, total: 5 } })), NOW)
  assert.deepEqual([down.art, down.tag, down.rest], ['still', 'Cooling', 'is cooling'])
  const shine = healWords(end(star('cooling', { life: 0.6 }), star('shining', { life: 1, brightFor: 30, lastScore: { got: 4, total: 4 } })), NOW)
  assert.deepEqual([shine.art, shine.tag, shine.rest, shine.next], ['glow', 'Shining', 'is shining', 'It should stay bright for about 4 weeks.'])
})

test("a sitting of hint rounds only: the star as it was, and hint rounds don't heal a star", () => {
  const hints = [{ n: 1, kind: 'hints', mode: 'typed', got: 3, total: 4 }, { n: 2, kind: 'missed', mode: 'typed', got: 1, total: 1 }]
  const w = healWords(end(star('dying'), star('dying', { daysLeft: 2 }), { rounds: hints }), NOW)
  assert.deepEqual(w, { art: 'still', stage: 'dying', tag: 'Dying', rest: 'needs a full round', got: null, total: null, next: "Hint rounds don't heal a star. Do one full round to heal it." })
  const unlit = healWords(end(NOT_LIT, NOT_LIT, { rounds: hints }), NOW)
  assert.deepEqual([unlit.tag, unlit.next], ['Not lit yet', "Hint rounds don't light a star. Do one full round to light it."])
})

test("the rounds as chips: a full round's number, hints or missed, and the marks", () => {
  assert.deepEqual(roundChip({ n: 1, kind: 'full', mode: 'typed', got: 2, total: 4 }), { label: 'Round 1', score: '2/4', spoken: 'Round 1, 2 of 4' })
  assert.deepEqual(roundChip({ n: 2, kind: 'hints', mode: 'typed', got: 3.5, total: 4 }), { label: 'Hints', score: '3½/4', spoken: 'With hints, 3 and a half of 4' })
  assert.deepEqual(roundChip({ n: 3, kind: 'missed', mode: 'paper', got: 1, total: 2 }), { label: 'Missed', score: '1/2', spoken: 'Missed points, 1 of 2' })
})

// ---------- the blank ----------

test('the blank: a speck for each word on screen, lifting off top first and all gone within the blank', () => {
  const texts = ['Relax every edge V - 1 times']
  const words = []
  let x = 0
  for (const m of texts[0].matchAll(/\S+/g)) {
    words.push({ text: m[0], x, y: 100, w: m[0].length * 9, h: 24, node: 0, start: m.index, end: m.index + m[0].length })
    x += m[0].length * 9 + 5
  }
  words.push({ text: 'lower', x: 0, y: 700, w: 45, h: 24, node: 1, start: 0, end: 5 })
  texts.push('lower')
  const plan = speckPlan(words, texts, { cap: 50, height: 800 })
  assert.equal(plan.length, words.length)
  assert.deepEqual(plan.map(g => g.text), words.map(w => w.text))
  assert.deepEqual(plan.map(g => [g.x, g.y, g.w, g.h]), words.map(w => [w.x, w.y, w.w, w.h]))
  for (const g of plan) {
    assert.ok(g.delay >= 0 && g.delay + SPECK_MS <= BLANK_MS, `${g.text} ends by the blank's end`)
    assert.ok(g.dy < 0, 'it lifts')
  }
  const top = plan.filter(g => g.y === 100).map(g => g.delay)
  assert.ok(Math.max(...top) < plan[plan.length - 1].delay, 'the top goes first')
  assert.deepEqual(speckPlan(words, texts, { cap: 50, height: 800 }), plan, 'the same words give the same plan')
})

test('the blank: the stagger spans the material on screen, however little of the screen it fills', () => {
  const texts = ['a b c d']
  const words = ['a', 'b', 'c', 'd'].map((text, i) => ({ text, x: 0, y: 120 + i * 30, w: 10, h: 24, node: 0, start: i * 2, end: i * 2 + 1 }))
  const plan = speckPlan(words, texts, { cap: 50, top: 120, height: 90 })
  assert.ok(plan[0].delay < 200, `the first starts at once (${plan[0].delay} ms)`)
  assert.ok(plan[3].delay >= 450, `the last goes at the end of the stagger (${plan[3].delay} ms)`)
  for (const g of plan) assert.ok(g.delay + SPECK_MS <= BLANK_MS)
  const bands = stripPlan({ x: 0, y: 500, w: 100, h: 100 }, 4, 100, 500)
  assert.ok(bands[0].delay < 200 && bands[3].delay >= 300, bands.map(b => b.delay).join(', '))
})

test('the blank: past the cap, each line of words goes as one, keeping its spacing', () => {
  const texts = ['one two three four five six']
  const at = [[0, 'one', 0, 100], [4, 'two', 40, 100], [8, 'three', 80, 100], [14, 'four', 0, 130], [19, 'five', 50, 130], [24, 'six', 100, 130]]
  const words = at.map(([start, text, x, y]) => ({ text, x, y, w: text.length * 10, h: 24, node: 0, start, end: start + text.length }))
  const plan = speckPlan(words, texts, { cap: 4, height: 800 })
  assert.deepEqual(plan.map(g => g.text), ['one two three', 'four five six'])
  assert.deepEqual([plan[0].x, plan[0].y, plan[0].w, plan[0].h], [0, 100, 130, 24])
  assert.deepEqual([plan[1].x, plan[1].w], [0, 130])
  // Still over the cap as lines: the first lines on screen go, the rest with the page.
  assert.equal(speckPlan(words, texts, { cap: 1, height: 800 }).length, 1)
  assert.deepEqual(speckPlan([], [], { cap: 4, height: 800 }), [])
})

test('the blank: a picture goes in bands, top first, the bands covering it exactly', () => {
  const bands = stripPlan({ x: 10, y: 200, w: 600, h: 300 }, 5, 900)
  assert.equal(bands.length, 5)
  assert.deepEqual(bands.map(b => [b.top, b.bottom]), [[0, 80], [20, 60], [40, 40], [60, 20], [80, 0]])
  for (let i = 1; i < bands.length; i++) assert.ok(bands[i].delay > bands[i - 1].delay)
  for (const b of bands) assert.ok(b.delay + SPECK_MS <= BLANK_MS && b.dy < 0)
})

// ---------- carrying on after a reload ----------

test('a round in progress comes back after a reload only if it is this round, on points the topic still has', () => {
  const ids = new Set(['a', 'b', 'c'])
  const kept = JSON.stringify({ n: 2, kind: 'missed', ids: ['b', 'c', 'gone'], mode: 'paper', phase: 'write', marks: { b: 1, gone: 1 }, looked: true })
  assert.deepEqual(roundInProgress(kept, 2, ids), { kind: 'missed', ids: ['b', 'c'], mode: 'paper', phase: 'write', marks: { b: 1 }, photo: null, looked: true })
  assert.equal(roundInProgress(kept, 3, ids), null, 'another round')
  for (const junk of [null, '', 'nope', '[]', '{"n":2}', JSON.stringify({ n: 2, kind: 'odd', ids: ['a'], mode: 'typed', phase: 'write' }),
    JSON.stringify({ n: 2, kind: 'full', ids: [], mode: 'typed', phase: 'write' }), JSON.stringify({ n: 2, kind: 'full', ids: ['a'], mode: 'typed', phase: 'result' })]) {
    assert.equal(roundInProgress(junk, 2, ids), null, String(junk))
  }
  const plain = roundInProgress(JSON.stringify({ n: 1, kind: 'full', ids: ['a', 'b', 'c'], mode: 'typed', phase: 'mark', marks: { a: 0.5, b: 7 } }), 1, ids)
  assert.deepEqual(plain, { kind: 'full', ids: ['a', 'b', 'c'], mode: 'typed', phase: 'mark', marks: { a: 0.5 }, photo: null, looked: false })
  // The photo of the user's page, uploaded already, comes back with it: a name of the server's own making, nothing else.
  const paper = { n: 1, kind: 'full', ids: ['a'], mode: 'paper', phase: 'mark', marks: {} }
  assert.equal(roundInProgress(JSON.stringify({ ...paper, photo: '12-0123456789abcdef01234567.jpg' }), 1, ids).photo, '12-0123456789abcdef01234567.jpg')
  for (const photo of ['../../etc/passwd', 'x.pdf', 'https://evil.test/a.jpg', 42]) {
    assert.equal(roundInProgress(JSON.stringify({ ...paper, photo }), 1, ids).photo, null, String(photo))
  }
})

// ---------- the page's calls ----------

test("a call that never reaches Blank says so as sentences, never in the browser's words; the server's own words stand", async t => {
  const real = globalThis.fetch
  t.after(() => { globalThis.fetch = real })
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
  await assert.rejects(api.post('/api/sittings/1/rounds', {}), e => e instanceof ApiError && e.status === 0 && e.message === UNREACHABLE)
  await assert.rejects(api.postKept('/api/sittings/1/activity', {}), e => e.status === 0 && e.message === UNREACHABLE)
  assert.equal(UNREACHABLE, "Blank can't be reached. Check your connection and try again.")
  // A reply with no words of its own (a proxy's page, say) says what a 500 says.
  globalThis.fetch = async () => new Response('<html>Bad gateway</html>', { status: 502 })
  await assert.rejects(api.get('/api/home'), e => e.status === 502 && e.message === WENT_WRONG)
  assert.equal(WENT_WRONG, 'Something went wrong.')
  globalThis.fetch = async () => Response.json({ error: 'No points were marked.' }, { status: 400 })
  await assert.rejects(api.get('/api/home'), e => e.status === 400 && e.message === 'No points were marked.')
  // A reply that says all is well but isn't JSON (the page itself, from a proxy or a wrong address) is no answer.
  globalThis.fetch = async () => new Response('<!doctype html><title>Blank</title>', { status: 200, headers: { 'Content-Type': 'text/html' } })
  await assert.rejects(api.get('/api/home'), e => e instanceof ApiError && e.status === 200 && e.message === WENT_WRONG)
  globalThis.fetch = async () => new Response('', { status: 201 })
  await assert.rejects(api.post('/api/cards', {}), e => e.status === 201 && e.message === WENT_WRONG)
  globalThis.fetch = async () => Response.json({ ok: true })
  assert.deepEqual(await api.post('/api/logout'), { ok: true })
  // Anything that isn't a failed call is said plainly.
  assert.equal(errorText(new TypeError('Failed to fetch')), WENT_WRONG)
  assert.equal(errorText('x'), WENT_WRONG)
  assert.equal(errorText(new ApiError(409, 'This sitting has already ended.')), 'This sitting has already ended.')
})

test("a refusal keeps the rest of its reply, so the page can read how many cards went before a send stopped", async t => {
  const real = globalThis.fetch
  t.after(() => { globalThis.fetch = real })
  globalThis.fetch = async () => Response.json({ error: '50 of the 70 cards reached GetFlashed before it stopped. Sign in first.', sent: 50 }, { status: 401 })
  const e = await api.post('/api/cards', {}).catch(x => x)
  assert.equal(e.message, '50 of the 70 cards reached GetFlashed before it stopped. Sign in first.')
  assert.equal(errorCount(e, 'sent'), 50)
  assert.equal(errorCount(e, 'left'), 0)
  assert.equal(errorCount(new ApiError(502, 'x', { sent: '5' }), 'sent'), 0)
  assert.equal(errorCount(new ApiError(502, 'x', { sent: -1 }), 'sent'), 0)
  assert.equal(errorCount(new TypeError('x'), 'sent'), 0)
  globalThis.fetch = async () => new Response('<html>Bad gateway</html>', { status: 502 })
  assert.equal((await api.get('/api/home').catch(x => x)).data, null)
})

// ---------- arriving ----------

test("only the app's own way to a sitting starts one or says it opened one; any other carries an open one on unmarked, or goes to the topic page", () => {
  assert.deepEqual(sittingArrival(true, true), { go: 'carry on', opened: true })
  assert.deepEqual(sittingArrival(false, true), { go: 'start', opened: true })
  // A reload, a restored tab, a typed address, Back or Forward, or "Sign in again".
  assert.deepEqual(sittingArrival(true, false), { go: 'carry on', opened: false })
  assert.deepEqual(sittingArrival(false, false), { go: 'topic page', opened: false })
})
