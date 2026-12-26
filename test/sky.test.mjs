// The sky's pure helpers in the page (src/lib/sky.ts): constellation lines, label placement, the camera and the words a
// star is described with. They run here with Node's type stripping, so sky.ts keeps to syntax that can simply be erased.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PLANE, constellationLines, placeLabels, frame, zoomAt, clampPan, skyBounds, stageLabel, verbFor, aboutDays, agoText,
  countdownText, starAriaLabel, skyCounts, countsText, needYou, nextStar, nextUp, examSoonText, readableColour, examText, skyCountText,
  cameraTarget, nearestInDirection, skyLabels, readingOrder, mapKeyTarget, CORE_R, HOLD, LABEL_R, viewAnnouncement, needYouText, scaleLabels,
  lineZoom, LIFE_ORDER, stageMeans, stageToDo, sparkle,
} from '../src/lib/sky.ts'
import { placeStar, subjectSlot } from '../server/sky.mjs'
import { STAGES } from '../server/stars.mjs'
import { nextToDo } from '../server/stats.mjs'
import { MOCKUP_STARS } from './testing/mockup-sky.mjs'

process.env.TZ = 'Europe/London'
const DAY = 86_400_000
const HOUR = 3_600_000
const NOW = new Date(2026, 11, 15, 18, 0).getTime() // Tuesday 15 December, 6pm

const NOT_LIT = { stage: 'new', life: 0, lifeDays: null, daysLeft: null, novaAt: null, fade: 0, lastTested: null, lastScore: null, brightFor: null }
const state = (stage, over = {}) => ({ ...NOT_LIT, stage, lifeDays: stage === 'new' ? null : 20, lastTested: stage === 'new' ? null : NOW - 5 * DAY, ...over })
const skyStar = (id, stage, over = {}, subjectId = 1) => ({ id, subjectId, name: `Star ${id}`, x: id * 100, y: 300, star: state(stage, over), pointCount: 5, rounds: 1 })

// A small seeded generator, so the property tests try the same thousands of cases every run.
function seeded(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const near = (actual, expected, eps) => assert.ok(Math.abs(actual - expected) < eps, `${actual} is not close to ${expected}`)
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const inside = (a, b) => a.x >= b.x - 1e-9 && a.y >= b.y - 1e-9 && a.x + a.w <= b.x + b.w + 1e-9 && a.y + a.h <= b.y + b.h + 1e-9

// ---------- constellation lines ----------

test('each constellation is joined by n - 1 lines that reach every one of its stars, and no line joins two constellations', () => {
  const stars = MOCKUP_STARS.map((s, i) => ({ id: i + 1, subjectId: { 'World War II': 10, 'Artificial Intelligence': 20, 'The Solar System': 30 }[s.code], x: s.x, y: s.y }))
  const edges = constellationLines(stars)
  const subjectOf = new Map(stars.map(s => [s.id, s.subjectId]))
  for (const e of edges) {
    assert.equal(subjectOf.get(e.a), e.subjectId, `line ${e.a}-${e.b} starts outside its constellation`)
    assert.equal(subjectOf.get(e.b), e.subjectId, `line ${e.a}-${e.b} ends outside its constellation`)
  }
  for (const [subjectId, n] of [[10, 12], [20, 8], [30, 8]]) {
    const own = edges.filter(e => e.subjectId === subjectId)
    assert.equal(own.length, n - 1, `subject ${subjectId}`)
    // Every star of the constellation is reached from its first star along its lines.
    const ids = stars.filter(s => s.subjectId === subjectId).map(s => s.id)
    const reached = new Set([ids[0]])
    for (let grew = true; grew;) {
      grew = false
      for (const e of own) {
        if (reached.has(e.a) !== reached.has(e.b)) { reached.add(e.a); reached.add(e.b); grew = true }
      }
    }
    assert.equal(reached.size, ids.length, `subject ${subjectId} is in one piece`)
  }
})

test('the lines are the shortest that join the stars: a star in the middle of a square joins all four corners', () => {
  const stars = [[1, 0, 0], [2, 100, 0], [3, 0, 100], [4, 100, 100], [5, 50, 50]].map(([id, x, y]) => ({ id, subjectId: 1, x, y }))
  const edges = constellationLines(stars)
  assert.equal(edges.length, 4)
  for (const e of edges) assert.ok(e.a === 5 || e.b === 5, `line ${e.a}-${e.b} misses the middle star`)
})

test('stars in a row are joined to their neighbours only', () => {
  const stars = [[1, 0], [2, 10], [3, 30], [4, 60]].map(([id, x]) => ({ id, subjectId: 7, x, y: 0 }))
  const pairs = constellationLines(stars).map(e => [e.a, e.b].sort((p, q) => p - q).join('-')).sort()
  assert.deepEqual(pairs, ['1-2', '2-3', '3-4'])
})

test('a constellation of one star has no lines, and an empty sky none at all', () => {
  assert.deepEqual(constellationLines([{ id: 1, subjectId: 1, x: 5, y: 5 }]), [])
  assert.deepEqual(constellationLines([]), [])
})

// ---------- labels ----------

test("a lone star's label sits centred below it, clear of its mark, sized for the zoom", () => {
  const placed = placeLabels([{ id: 1, x: 500, y: 400, r: 30, w: 120, h: 20, stage: 'shining' }], { z: 2, gap: 4 })
  // On screen 120 x 20 and 4 px clear; at twice the size that is 60 x 10 and 2 in the plane.
  assert.deepEqual(placed.get(1), { side: 'below', box: { x: 470, y: 432, w: 60, h: 10 } })
})

test("a label that would cover its neighbour's goes above its star instead", () => {
  const items = [1, 2].map(id => ({ id, x: 460 + id * 40, y: 400, r: 20, w: 100, h: 20, stage: 'shining' }))
  const placed = placeLabels(items, { z: 1, gap: 0 })
  assert.equal(placed.get(1).side, 'below')
  assert.equal(placed.get(2).side, 'above')
})

test('labels keep the space asked for between them, not just clear of each other', () => {
  // Below their stars these two labels would just touch (450 to 550, then 550 to 650).
  const items = [1, 2].map(id => ({ id, x: 400 + id * 100, y: 400, r: 20, w: 100, h: 20, stage: 'shining' }))
  assert.equal(placeLabels(items, { z: 1, gap: 0 }).get(2).side, 'below')
  assert.equal(placeLabels(items, { z: 1, gap: 0, space: 10 }).get(2).side, 'above')
})

test('a dying star claims the space first, even after a shining one in the list', () => {
  const items = [
    { id: 1, x: 500, y: 400, r: 20, w: 100, h: 20, stage: 'shining' },
    { id: 2, x: 540, y: 400, r: 20, w: 100, h: 20, stage: 'dying' },
  ]
  const placed = placeLabels(items, { z: 1, gap: 0 })
  assert.equal(placed.get(2).side, 'below')
  assert.equal(placed.get(1).side, 'above')
})

test('the order is dying, then supernova, then red giant, then the rest', () => {
  // Five stars on one spot: only the first label placed can go below, the next above, then right, then left.
  const items = ['cooling', 'giant', 'nova', 'shining', 'dying'].map((stage, i) => ({ id: i + 1, x: 800, y: 500, r: 20, w: 60, h: 20, stage }))
  const placed = placeLabels(items, { z: 1, gap: 0 })
  assert.equal(placed.get(5).side, 'below') // dying
  assert.equal(placed.get(3).side, 'above') // nova
  assert.equal(placed.get(2).side, 'right') // giant
  assert.equal(placed.get(1).side, 'left') // cooling, the first of the rest in the list
  assert.equal(placed.has(4), false) // shining: no room left
})

test('labels that fit nowhere are hidden, and show once zoomed in', () => {
  const row = [0, 30, 60, 90, 120].map((x, i) => ({ id: i + 1, x: 700 + x, y: 500, r: 10, w: 100, h: 20, stage: 'shining' }))
  assert.ok(placeLabels(row, { z: 0.5, gap: 0 }).size < 5)
  const close = placeLabels(row, { z: 4, gap: 0 })
  assert.equal(close.size, 5)
  for (const p of close.values()) assert.equal(p.side, 'below')
})

test("the selected star's label always shows, even when it is the least urgent in a crowd", () => {
  const crowd = [0, 30, 60, 90, 120].map((x, i) => ({ id: i + 1, x: 700 + x, y: 500, r: 10, w: 100, h: 20, stage: 'dying' }))
  const quiet = { id: 9, x: 760, y: 500, r: 10, w: 100, h: 20, stage: 'new' }
  assert.equal(placeLabels([...crowd, quiet], { z: 0.5, gap: 0 }).has(9), false)
  assert.ok(placeLabels([...crowd, quiet], { z: 0.5, gap: 0, selected: 9 }).has(9))
})

test("labels keep off obstacles such as a constellation's name", () => {
  const item = { id: 1, x: 500, y: 400, r: 20, w: 100, h: 20, stage: 'shining' }
  const placed = placeLabels([item], { z: 1, gap: 0, obstacles: [{ x: 480, y: 425, w: 40, h: 10 }] })
  assert.equal(placed.get(1).side, 'above')
})

test('a label never covers the middle of another star, whatever either is: it goes to the first clear side or corner, or is left out', () => {
  const star = { id: 1, x: 500, y: 400, r: 20, w: 100, h: 20, stage: 'dying' }
  const place = (...obstacles) => placeLabels([star], { z: 1, obstacles }).get(1)?.side
  const below = { x: 490, y: 420, w: 20, h: 20 }
  const above = { x: 490, y: 360, w: 20, h: 20 }
  const right = { x: 540, y: 390, w: 20, h: 20 }
  const left = { x: 440, y: 390, w: 20, h: 20 }
  assert.equal(place(), 'below')
  assert.equal(place(below), 'above')
  assert.equal(place(below, above), 'right')
  assert.equal(place(below, above, right), 'left')
  assert.equal(place(below, above, right, left), 'below-right')
  const corner = (x, y) => ({ x, y, w: 10, h: 10 })
  assert.equal(place(below, above, right, left, corner(560, 420)), 'below-left')
  assert.equal(place(below, above, right, left, corner(560, 420), corner(430, 420)), 'above-right')
  assert.equal(place(below, above, right, left, corner(560, 420), corner(430, 420), corner(560, 370)), 'above-left')
  assert.equal(place(below, above, right, left, corner(560, 420), corner(430, 420), corner(560, 370), corner(430, 370)), undefined)
})

test('a label stays inside the bounds: a star at the right edge puts it on the left', () => {
  const placed = placeLabels([{ id: 1, x: 1590, y: 500, r: 10, w: 100, h: 20, stage: 'shining' }], {
    z: 1, gap: 0, bounds: { x: 0, y: 0, w: PLANE.w, h: PLANE.h },
  })
  assert.deepEqual(placed.get(1), { side: 'left', box: { x: 1480, y: 490, w: 100, h: 20 } })
})

test('across thousands of crowded skies no two labels overlap, none covers an obstacle or leaves the bounds, and the selected one always shows', () => {
  const rnd = seeded(2026)
  const stages = ['new', 'shining', 'cooling', 'giant', 'dying', 'nova', 'remnant']
  for (let trial = 0; trial < 400; trial++) {
    const n = 2 + Math.floor(rnd() * 60)
    const spread = 80 + rnd() * 600
    const cx = 300 + rnd() * 1000
    const cy = 200 + rnd() * 600
    const items = Array.from({ length: n }, (_, i) => ({
      id: i + 1, x: cx + (rnd() - 0.5) * spread, y: cy + (rnd() - 0.5) * spread * 0.7, r: 8 + rnd() * 60,
      w: 40 + rnd() * 160, h: 16 + rnd() * 24, stage: stages[Math.floor(rnd() * stages.length)], tie: rnd() * 10,
    }))
    const obstacles = Array.from({ length: Math.floor(rnd() * 4) }, () => ({ x: cx + (rnd() - 0.5) * spread, y: cy + (rnd() - 0.5) * spread, w: 60, h: 20 }))
    const selected = rnd() < 0.7 ? 1 + Math.floor(rnd() * n) : null
    const bounds = { x: 0, y: 0, w: PLANE.w, h: PLANE.h }
    const placed = placeLabels(items, { z: 0.3 + rnd() * 2.5, gap: 4, selected, obstacles, bounds })
    const boxes = [...placed.entries()]
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        assert.ok(!overlaps(boxes[i][1].box, boxes[j][1].box), `trial ${trial}: labels ${boxes[i][0]} and ${boxes[j][0]} overlap`)
      }
      if (boxes[i][0] === selected) continue // the selected label shows even if nothing is free for it
      for (const o of obstacles) assert.ok(!overlaps(boxes[i][1].box, o), `trial ${trial}: label ${boxes[i][0]} covers an obstacle`)
      assert.ok(inside(boxes[i][1].box, bounds), `trial ${trial}: label ${boxes[i][0]} leaves the bounds`)
    }
    if (selected != null) assert.ok(placed.has(selected), `trial ${trial}: the selected label is missing`)
  }
})

// ---------- a map's labels and constellation names ----------

// Text as wide as half its size per character, so widths can be worked out by hand.
const measureFake = (text, _weight, size) => text.length * size * 0.5
const TYPE = { name: 14, nameLine: 17, sub: 12, subLine: 15, maxW: 190, code: 15, codeLine: 19, full: 12.5, fullLine: 16, tagW: 260 }
const subject = (id, code, name, over = {}) => ({ id, code, name, colour: '#45e6cf', examDate: null, examAt: null, gone: false, sky: { cx: 470, cy: 560, r: 330 }, ...over })
const placed = (id, subjectId, x, y, stage, over = {}) => ({ id, subjectId, name: `Star ${id}`, x, y, star: state(stage, over), pointCount: 4, rounds: 1 })
const layoutOf = (over = {}) => skyLabels({
  stars: [], subjects: [], focus: null, selected: null, mode: 'all', cam: { tx: 0, ty: 0, z: 1 }, view: { w: 1600, h: 1000 },
  type: TYPE, measure: measureFake, now: NOW, ...over,
})

test("a constellation's name sits just above and left of its stars, in its colour made readable", () => {
  // Left of the giant's mark (200 - 38) and above the shining star's (330 - 26), 6 px clear.
  const { names } = layoutOf({ subjects: [subject(1, 'CSC2032', 'Algorithms')], stars: [placed(11, 1, 300, 330, 'shining'), placed(12, 1, 200, 470, 'giant')] })
  // 'Algorithms' at 12.5 px is the wider line: 62.5, then 4 to spare.
  assert.deepEqual(names, [{ id: 1, x: 162, y: 298, w: 67, code: 'CSC2032', name: 'Algorithms', colour: '#45e6cf' }])
  const dark = layoutOf({ subjects: [subject(1, 'CSC2032', 'Algorithms', { colour: '#1a237e' })], stars: [placed(11, 1, 300, 330, 'shining')] })
  assert.notEqual(dark.names[0].colour, '#1a237e')
})

test("an empty constellation's name sits at its region", () => {
  const { names } = layoutOf({ subjects: [subject(2, 'CSC2031', '', { sky: { cx: 1180, cy: 300, r: 280 } })] })
  assert.equal(names.length, 1)
  assert.equal(names[0].x, 1180 - 168)
  assert.equal(names[0].y, 300 - 168 - 6)
})

test('while one constellation is in focus only its name shows, and only its stars are named', () => {
  const stars = [placed(11, 1, 300, 330, 'shining'), placed(21, 2, 1100, 300, 'shining')]
  const { names, labels } = layoutOf({ subjects: [subject(1, 'A', ''), subject(2, 'B', '', { sky: { cx: 1180, cy: 300, r: 280 } })], stars, focus: 2 })
  assert.deepEqual(names.map(n => n.id), [2])
  assert.deepEqual([...labels.keys()], [21])
})

test("a name that would sit under the page's panels goes below its stars instead, or waits when there is no room", () => {
  const args = { subjects: [subject(1, 'CSC2032', 'Algorithms')], stars: [placed(11, 1, 300, 330, 'shining')] }
  assert.equal(layoutOf(args).names[0].y, 298)
  // Under a panel 320 deep, above is taken: below and left of its star, 6 clear (330 + 26 + 6, then its 35 high).
  const below = layoutOf({ ...args, inset: { top: 320, right: 0, bottom: 0, left: 0 } }).names
  assert.deepEqual([below[0].x, below[0].y], [274, 397])
  // With panels above and below leaving 60 px between them, there is no room for it anywhere.
  assert.equal(layoutOf({ ...args, inset: { top: 320, right: 0, bottom: 620, left: 0 } }).names.length, 0)
})

test('a long name is cut short to the room it has, never dropped; with almost no room it waits', () => {
  const code = 'Introduction to the Philosophy of Mind and Language' // no module code: all of it is the code
  const wide = layoutOf({ subjects: [subject(1, code, '')], stars: [placed(11, 1, 400, 400, 'shining')] })
  assert.equal(wide.names[0].w, 260) // the cap
  assert.equal(wide.names[0].code, code)
  const edge = layoutOf({ subjects: [subject(1, code, '')], stars: [placed(11, 1, 1500, 400, 'shining')] })
  assert.equal(edge.names[0].w, 1600 - (1500 - 26) - 4) // the room left to the screen's edge: 122
  const none = layoutOf({ subjects: [subject(1, code, '')], stars: [placed(11, 1, 1590, 400, 'shining')] })
  assert.equal(none.names.length, 0)
})

test('a module code with its own name waits for room; a name with no module code is cut short instead', () => {
  const coded = [subject(1, 'CSC2032', 'Algorithms')]
  // Room for the code (52.5 at 15 px) but not all of the name: shown, the name cut.
  const near = layoutOf({ subjects: coded, stars: [placed(11, 1, 1560, 400, 'shining')] })
  assert.equal(near.names[0].w, 1600 - (1560 - 26) - 4)
  // Less room than the code: it waits, never "CS..." on its own.
  assert.equal(layoutOf({ subjects: coded, stars: [placed(11, 1, 1575, 400, 'shining')] }).names.length, 0)
  // The same room for a name that is all code: cut short.
  const plain = layoutOf({ subjects: [subject(1, 'Philosophy of Mind', '')], stars: [placed(11, 1, 1575, 400, 'shining')] })
  assert.equal(plain.names[0].w, 1600 - (1575 - 26) - 4)
})

test("a constellation's name keeps clear of stars, moving to another corner of its stars when one is in the way", () => {
  const subjects = [subject(1, 'CSC2032', ''), subject(2, 'CSC2031', '', { sky: { cx: 300, cy: 200, r: 100 } })]
  const own = [placed(11, 1, 300, 330, 'shining'), placed(12, 1, 500, 330, 'shining')]
  // Alone, the name sits above and left of its stars.
  assert.equal(layoutOf({ subjects: subjects.slice(0, 1), stars: own }).names[0].x, 274)
  // A star of the other constellation right where it would go: it moves above and right (526 less its 57).
  const { names } = layoutOf({ subjects, stars: [...own, placed(21, 2, 300, 288, 'shining')] })
  const name = names.find(n => n.id === 1)
  assert.equal(name.x, 526 - 57)
  assert.equal(name.y, 298)
})

test("across random skies no constellation name covers a star's bright middle", () => {
  const rnd = seeded(31)
  const stages = ['new', 'shining', 'cooling', 'giant', 'dying', 'nova', 'remnant']
  for (let trial = 0; trial < 200; trial++) {
    const subjects = Array.from({ length: 1 + Math.floor(rnd() * 6) }, (_, i) => subject(i + 1, `CSC20${i}${i}`, rnd() < 0.5 ? 'Some module name' : ''))
    const stars = Array.from({ length: 5 + Math.floor(rnd() * 50) }, (_, i) => placed(100 + i, 1 + Math.floor(rnd() * subjects.length),
      80 + rnd() * 1440, 80 + rnd() * 840, stages[Math.floor(rnd() * stages.length)], { daysLeft: 3, life: 0.1, novaAt: NOW - HOUR }))
    const z = 0.4 + rnd() * 1.2
    const { names } = layoutOf({ subjects, stars, cam: { tx: 0, ty: 0, z }, view: { w: 1600 * z, h: 1000 * z } })
    for (const n of names) {
      const h = TYPE.codeLine + (subjects.find(s => s.id === n.id).name ? TYPE.fullLine : 0)
      const box = { x: n.x, y: n.y - h / z, w: n.w / z, h: h / z }
      for (const s of stars) {
        const c = Math.max(CORE_R[s.star.stage], 6 / z)
        assert.ok(!overlaps(box, { x: s.x - c, y: s.y - c, w: 2 * c, h: 2 * c }), `trial ${trial}: name ${n.id} covers star ${s.id}`)
      }
    }
  }
})

test('two constellation names never overlap: the later moves to another corner of its stars', () => {
  const stars = [placed(11, 1, 300, 330, 'shining'), placed(21, 2, 320, 340, 'shining')]
  const { names } = layoutOf({ subjects: [subject(1, 'CSC2032', 'Algorithms'), subject(2, 'CSC2031', 'Security')], stars })
  assert.deepEqual(names.map(n => n.id), [1, 2])
  // Above it on either side is the first name: below and left, 6 clear of its star (340 + 26 + 6, then 35 high).
  assert.deepEqual([names[1].x, names[1].y], [294, 407])
  const box = n => ({ x: n.x, y: n.y - 35, w: n.w, h: 35 })
  assert.ok(!overlaps(box(names[0]), box(names[1])))
})

test("stars' labels keep clear of constellation names and of the boxes they are told to avoid", () => {
  // The name of constellation 2 sits right where star 11's label would go below it.
  const stars = [placed(11, 1, 300, 300, 'shining'), placed(21, 2, 300, 400, 'shining')]
  const { names, labels } = layoutOf({ subjects: [subject(1, 'A', ''), subject(2, 'CSC2031', 'Security')], stars })
  const name = names.find(n => n.id === 2)
  const nameBox = { x: name.x, y: name.y - TYPE.codeLine - TYPE.fullLine, w: name.w, h: TYPE.codeLine + TYPE.fullLine }
  assert.ok(!overlaps(labels.get(11).box, nameBox), 'label 11 covers the name')
  assert.notEqual(labels.get(11).side, 'below')
  // A zoom control on screen right where star 31's label would go below it: the label goes elsewhere.
  const solo = [placed(31, 1, 800, 500, 'shining')]
  assert.equal(layoutOf({ subjects: [subject(1, 'A', '')], stars: solo }).labels.get(31).side, 'below')
  const avoid = [{ x: 760, y: 520, w: 80, h: 60 }]
  const moved = layoutOf({ subjects: [subject(1, 'A', '')], stars: solo, avoid }).labels.get(31)
  assert.notEqual(moved.side, 'below')
  assert.ok(!overlaps(moved.box, avoid[0]))
})

test('labels: none names nothing; urgent names only dying stars and supernovas, and the picked star', () => {
  const stars = [placed(1, 1, 300, 300, 'shining'), placed(2, 1, 700, 300, 'dying', { daysLeft: 2, life: 0.1 }),
    placed(3, 1, 1100, 300, 'nova', { novaAt: NOW - 3 * HOUR }), placed(4, 1, 300, 700, 'cooling', { brightFor: 3 })]
  const subjects = [subject(1, 'A', '')]
  const none = layoutOf({ stars, subjects, mode: 'none' })
  assert.equal(none.labels.size + none.names.length, 0)
  assert.deepEqual([...layoutOf({ stars, subjects, mode: 'urgent' }).labels.keys()].sort(), [2, 3])
  assert.deepEqual([...layoutOf({ stars, subjects, mode: 'urgent', selected: 4 }).labels.keys()].sort(), [2, 3, 4])
  // Dying stars and supernovas carry their countdown under the name.
  const urgent = layoutOf({ stars, subjects, mode: 'urgent' })
  assert.equal(urgent.labels.get(2).sub, 'goes supernova in 2 days')
  assert.equal(urgent.labels.get(3).sub, 'went supernova today')
  assert.equal(layoutOf({ stars, subjects }).labels.get(1).sub, '')
})

test('labels: pointed names no star but the one pointed at, and moves no constellation for it', () => {
  const stars = [placed(1, 1, 300, 300, 'shining'), placed(2, 1, 700, 300, 'dying', { daysLeft: 2, life: 0.1 }), placed(3, 2, 1200, 700, 'new')]
  const args = { stars, subjects: [subject(1, 'A', ''), subject(2, 'B', '')], mode: 'pointed' }
  const quiet = layoutOf(args)
  assert.equal(quiet.labels.size, 0)
  assert.deepEqual(quiet.names.map(n => n.code), ['A', 'B'])
  for (const { id } of stars) {
    const { labels, names } = layoutOf({ ...args, pointed: id })
    assert.deepEqual([...labels.keys()], [id])
    assert.deepEqual(names, quiet.names)
  }
  assert.equal(layoutOf({ ...args, pointed: 2 }).labels.get(2).sub, 'goes supernova in 2 days')
  // A star gone since names nothing, and pointing changes no other map.
  assert.deepEqual(layoutOf({ ...args, pointed: 9 }), quiet)
  for (const mode of ['all', 'urgent', 'focus', 'none']) assert.deepEqual(layoutOf({ ...args, mode, pointed: 1 }), layoutOf({ ...args, mode }))
})

test('the name of the star pointed at has room round it for its backing, clear of the rest where some side is, and always shows', () => {
  // 'Star 1' is 42 wide at 7 px a character: with a label's 4 to spare and 8 of backing all round, 62 by 33. Under its
  // star that is from y 240 (200 + 36 + 4) to 273, and the middle of a star at y 289 starts there (16 less).
  const subjects = [subject(1, 'A', '')]
  const at = (others, over) => layoutOf({ stars: [placed(1, 1, 500, 200, 'new'), ...others], subjects, mode: 'pointed', pointed: 1, tags: 'none', ...over }).labels.get(1)
  const under = y => [placed(2, 1, 500, y, 'new')]
  assert.deepEqual(at(under(289)), { side: 'below', box: { x: 469, y: 240, w: 62, h: 33 }, w: 62, lines: 1, sub: '' })
  assert.equal(at(under(288)).side, 'above')
  // The sky ending under it does the same.
  assert.equal(at([], { view: { w: 1600, h: 273 } }).side, 'below')
  assert.equal(at([], { view: { w: 1600, h: 272 } }).side, 'above')
  // Hemmed in, it goes where it covers the least: every side has a star's middle whole under it, but the left one, which
  // the star at (429, 230) reaches 2.5 px into. With the sky's edge at x 400 the left side would leave it.
  const hem = [[0, 56], [0, -56], [71, 0], [-71, 30], [60, 46], [60, -46], [-60, -46]].map(([x, y], i) => placed(2 + i, 1, 500 + x, 200 + y, 'new'))
  assert.equal(at(hem).side, 'left')
  assert.equal(at(hem, { inset: { top: 0, right: 0, bottom: 0, left: 400 } }).side, 'below-left')
})

test('on two lines the star pointed at is given only the width they take; on any other map a name keeps the widest', () => {
  // 'Topic one: introduction to algorithms' is 259 wide, past the 190 a line may take. Broken after 'introduction' the
  // longer line is 'Topic one: introduction', 161: then 4 to spare and the backing's 16.
  const label = (name, over) => layoutOf({ stars: [{ ...placed(1, 1, 700, 300, 'new'), name }], subjects: [subject(1, 'A', '')], mode: 'pointed', pointed: 1, ...over }).labels.get(1)
  const long = 'Topic one: introduction to algorithms'
  assert.deepEqual([label(long).lines, label(long).w], [2, 181])
  assert.deepEqual([label(long, { mode: 'all' }).lines, label(long, { mode: 'all' }).w], [2, 194])
  // On one line, its own width; too long even for two, or one long word, the widest.
  assert.equal(label('Heaps').w, 55)
  assert.equal(label('Every way there is to sort a very long list of things in place, one after the other').w, 210)
  assert.equal(label('Pneumonoultramicroscopicsilicovolcanoconiosis').w, 210)
})

test('across random skies the star pointed at is named on the side where it covers the least, and always in the sky', () => {
  const rnd = seeded(53)
  const type = scaleLabels(TYPE, 1.3)
  const stages = ['new', 'shining', 'cooling', 'giant', 'dying', 'nova', 'remnant']
  const names = ['Heaps', 'Dynamic programming', 'Best, worst and average case performance analysis']
  const sky = { x: 0, y: 0, w: 1600, h: 1000 }
  const seen = { clear: 0, hemmed: 0 }
  for (let trial = 0; trial < 600; trial++) {
    const subjects = Array.from({ length: 1 + Math.floor(rnd() * 6) }, (_, i) => subject(i + 1, `CSC20${i}${i}`, ''))
    const stars = Array.from({ length: 1 + Math.floor(rnd() * 70) }, (_, i) => ({
      ...placed(i + 1, 1 + Math.floor(rnd() * subjects.length), 60 + rnd() * 1480, 60 + rnd() * 880, stages[Math.floor(rnd() * 7)], { daysLeft: 3, life: 0.1, novaAt: NOW - HOUR }),
      name: names[i % 3],
    }))
    const z = 0.45 + rnd() * 0.3
    const args = { subjects, stars, mode: 'pointed', tags: 'code', type, cam: { tx: 0, ty: 0, z }, view: { w: 1600 * z, h: 1000 * z } }
    const star = stars[Math.floor(rnd() * stars.length)]
    const { labels, names: tags } = layoutOf({ ...args, pointed: star.id })
    assert.deepEqual([...labels.keys()], [star.id])
    assert.deepEqual(tags, layoutOf(args).names, `trial ${trial}: a constellation's name moved`)
    const { box } = labels.get(star.id)
    assert.ok(inside(box, sky), `trial ${trial}: its name leaves the sky`)
    // How much of the other stars' middles, and of the constellations' names with 3 px round them, a label would cover.
    const inTheWay = [
      ...stars.filter(s => s !== star).map(({ x, y, star: { stage } }) => { const c = Math.max(CORE_R[stage], HOLD[stage].core / z); return { x: x - c, y: y - c, w: 2 * c, h: 2 * c } }),
      ...tags.map(n => ({ x: n.x - 3 / z, y: n.y - (type.codeLine + 3) / z, w: (n.w + 6) / z, h: (type.codeLine + 6) / z })),
    ]
    const covers = a => inTheWay.filter(b => overlaps(a, b)).reduce((sum, b) => sum + (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * (Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)), 0)
    // Its eight places: 4 px off the star's mark straight out, and 0.72 of that each way at the corners.
    const { w, h } = box
    const off = Math.max(LABEL_R[star.star.stage], HOLD[star.star.stage].label / z) + 4 / z
    const along = (at, way, far, size) => (way === 0 ? at - size / 2 : way > 0 ? at + far : at - far - size)
    const places = [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]].map(([x, y]) => {
      const far = x && y ? off * 0.72 : off
      return { x: along(star.x, x, far, w), y: along(star.y, y, far, h), w, h }
    })
    const least = Math.min(...places.filter(p => inside(p, sky)).map(covers))
    near(covers(box), least, 1e-6)
    seen[least === 0 ? 'clear' : 'hemmed'] += 1
  }
  assert.ok(seen.clear > 100 && seen.hemmed > 20, JSON.stringify(seen))
})

test("the picked star's label keeps clear of the ring round it, even as it swells", () => {
  // At zoom 1 a shining star's ring is 26 + 10 = 36 px; the label keeps 6 more, then its 4 px gap: 330 + 46.
  const { labels } = layoutOf({ subjects: [subject(1, 'A', '')], stars: [placed(11, 1, 300, 330, 'shining')], selected: 11 })
  assert.equal(labels.get(11).side, 'below')
  assert.equal(labels.get(11).box.y, 376)
})

// ---------- the camera ----------

test('frame fits two stars edge to edge on the tighter side and centres them on the other', () => {
  assert.deepEqual(frame([{ x: 0, y: 0 }, { x: 100, y: 50 }], { w: 300, h: 200 }), { tx: 0, ty: 25, z: 3 })
})

test("frame keeps clear of the inset and the margin, centring the stars in what is left", () => {
  const inset = { top: 50, right: 100, bottom: 50, left: 0 }
  // Free area 300 x 200; with a 10 px margin each side, 280 x 180 for a 100 x 100 square: 1.8 to fit.
  assert.deepEqual(frame([{ x: 0, y: 0 }, { x: 100, y: 100 }], { w: 400, h: 300 }, inset, { margin: 10 }), { tx: 60, ty: 60, z: 1.8 })
})

test('frame zooms no closer than its limit, so one star sits in the middle at that zoom', () => {
  assert.deepEqual(frame([{ x: 800, y: 500 }], { w: 1000, h: 600 }, undefined, { maxZ: 1.2 }), { tx: -460, ty: -300, z: 1.2 })
})

test('frame with no stars shows the whole plane', () => {
  const cam = frame([], { w: 800, h: 400 })
  for (const [x, y] of [[0, 0], [PLANE.w, PLANE.h]]) {
    const sx = cam.tx + x * cam.z
    const sy = cam.ty + y * cam.z
    assert.ok(sx >= -1e-9 && sx <= 800 + 1e-9 && sy >= -1e-9 && sy <= 400 + 1e-9, `corner ${x},${y} is at ${sx},${sy}`)
  }
})

test('frame fits every given star inside the viewport with its padding, whatever the sky and the screen', () => {
  const rnd = seeded(15)
  for (let trial = 0; trial < 2000; trial++) {
    const n = 1 + Math.floor(rnd() * 60)
    const pts = Array.from({ length: n }, () => ({ x: rnd() * PLANE.w, y: rnd() * PLANE.h }))
    const view = { w: 280 + rnd() * 1400, h: 280 + rnd() * 800 }
    const inset = { top: rnd() * view.h * 0.25, right: rnd() * view.w * 0.3, bottom: rnd() * view.h * 0.3, left: rnd() * view.w * 0.1 }
    const margin = rnd() * 60
    const cam = frame(pts, view, inset, { margin, maxZ: 3 })
    assert.ok(cam.z > 0 && Number.isFinite(cam.z), `trial ${trial}: zoom ${cam.z}`)
    for (const p of pts) {
      const sx = cam.tx + p.x * cam.z
      const sy = cam.ty + p.y * cam.z
      assert.ok(sx >= inset.left - 1e-6 && sx <= view.w - inset.right + 1e-6, `trial ${trial}: x ${sx} outside ${inset.left}..${view.w - inset.right}`)
      assert.ok(sy >= inset.top - 1e-6 && sy <= view.h - inset.bottom + 1e-6, `trial ${trial}: y ${sy} outside ${inset.top}..${view.h - inset.bottom}`)
    }
  }
})

test('zooming keeps the point under the pointer where it is', () => {
  // Under (300, 250) is the plane's (200, 200); at zoom 2 it must still be there.
  assert.deepEqual(zoomAt({ tx: 100, ty: 50, z: 1 }, 2, { x: 300, y: 250 }), { tx: -100, ty: -150, z: 2 })
})

test('panning stops with the edge of the plane in the middle of the view', () => {
  // The middle of a 1000 x 500 view is (500, 250). With tx 900 it would show the plane's x -400: held at x 0.
  assert.deepEqual(clampPan({ tx: 900, ty: 0, z: 1 }, { w: 1000, h: 500 }), { tx: 500, ty: 0, z: 1 })
  assert.deepEqual(clampPan({ tx: -2000, ty: -900, z: 1 }, { w: 1000, h: 500 }), { tx: 500 - PLANE.w, ty: 250 - PLANE.h, z: 1 })
  // Within the plane nothing changes.
  assert.deepEqual(clampPan({ tx: -100, ty: -50, z: 1 }, { w: 1000, h: 500 }), { tx: -100, ty: -50, z: 1 })
})

test('the sky a map moves over is the plane widened to every point given', () => {
  assert.deepEqual(skyBounds([]), { x: 0, y: 0, w: PLANE.w, h: PLANE.h })
  assert.deepEqual(skyBounds([{ x: -200, y: 300 }, { x: 2600, y: 1900 }]), { x: -200, y: 0, w: 2800, h: 1900 })
})

test('panning stops with the edge of the sky, wherever its stars have taken it', () => {
  const bounds = skyBounds([{ x: 2600, y: 1900 }])
  // The middle of a 1000 x 500 view is (500, 250): it goes as far as x 2600, y 1900, and no further.
  assert.deepEqual(clampPan({ tx: -5000, ty: -5000, z: 1 }, { w: 1000, h: 500 }, undefined, bounds), { tx: 500 - 2600, ty: 250 - 1900, z: 1 })
  assert.deepEqual(clampPan({ tx: -1500, ty: -1000, z: 1 }, { w: 1000, h: 500 }, undefined, bounds), { tx: -1500, ty: -1000, z: 1 })
})

test('with minZ, fit-all shows the middle of a sky too big for it, and brings a focus off the screen into view', () => {
  const all = [{ x: 0, y: 0 }, { x: 4000, y: 2000 }]
  const view = { w: 1000, h: 500 }
  const whole = cameraTarget('fit-all', all, [], view, undefined, { minZ: 0.7 })
  near(whole.z, 0.7, 1e-9)
  // The sky's middle, (2000, 1000), in the view's middle.
  near(whole.tx, 500 - 2000 * 0.7, 1e-9)
  near(whole.ty, 250 - 1000 * 0.7, 1e-9)
  // A focus in view leaves the camera where it is; one off the screen comes into view at the same zoom.
  assert.deepEqual(cameraTarget('fit-all', all, [{ x: 1900, y: 950 }, { x: 2100, y: 1050 }], view, undefined, { minZ: 0.7 }), whole)
  const off = [{ x: 3700, y: 1700 }, { x: 3900, y: 1900 }]
  const moved = cameraTarget('fit-all', all, off, view, undefined, { minZ: 0.7 })
  near(moved.z, 0.7, 1e-9)
  for (const p of off) {
    const x = p.x * moved.z + moved.tx
    const y = p.y * moved.z + moved.ty
    assert.ok(x >= 0 && x <= view.w && y >= 0 && y <= view.h, `${p.x}, ${p.y} is at ${x}, ${y} on screen`)
  }
  // A sky that fits at minZ is framed as before.
  near(cameraTarget('fit-all', [{ x: 0, y: 0 }, { x: 400, y: 200 }], [], view, undefined, { minZ: 0.7 }).z, 2.5, 1e-9)
})

test('fill frames every point as large as it goes, whatever is in focus or at home, and widens as points are added', () => {
  const view = { w: 1000, h: 500 }
  const few = [{ x: 1800, y: 500 }, { x: 2200, y: 700 }]
  const cam = cameraTarget('fill', few, [], view, undefined, { margin: 50, maxZ: 1.6 })
  near(cam.z, 1.6, 1e-9) // 400 x 200 in 900 x 400 would be 2, past the closest it comes
  near(2000 * cam.z + cam.tx, 500, 1e-9) // its middle in the map's middle
  near(600 * cam.z + cam.ty, 250, 1e-9)
  const more = [...few, { x: 200, y: 500 }]
  near(cameraTarget('fill', more, [], view, undefined, { margin: 50, maxZ: 1.6 }).z, 900 / 2000, 1e-9)
  assert.deepEqual(cameraTarget('fill', more, few, view, undefined, { margin: 50, maxZ: 1.6, home: few }), cameraTarget('fill', more, [], view, undefined, { margin: 50, maxZ: 1.6 }))
})

test('a sky that nearly fits at minZ is shown whole with its margin, not cropped to it', () => {
  const view = { w: 1000, h: 500 }
  const nearly = [{ x: 0, y: 0 }, { x: 1500, y: 600 }] // fits at 1000 / 1500 = 0.667 of a wanted 0.7
  near(cameraTarget('fit-all', nearly, [], view, undefined, { minZ: 0.7 }).z, 1000 / 1500, 1e-9)
  const big = [{ x: 0, y: 0 }, { x: 1700, y: 600 }] // 0.588: too far out
  near(cameraTarget('fit-all', big, [], view, undefined, { minZ: 0.7 }).z, 0.7, 1e-9)
})

test('a map that can be moved is slid to show more sky beside a part of it; one that can not keeps that part in the middle', () => {
  const view = { w: 1000, h: 500 }
  const all = [{ x: 0, y: 0 }, { x: 4000, y: 400 }]
  const edge = [{ x: 3800, y: 100 }, { x: 4000, y: 300 }]
  const middle = cam => (500 - cam.tx) / cam.z
  assert.ok(middle(cameraTarget('fit-focus', all, edge, view, undefined, {})) < 3900)
  near(middle(cameraTarget('fit-focus', all, edge, view, undefined, { still: true })), 3900, 1e-6)
})

test('a sky too big to show whole opens on its home, the constellation of the star to do next; one that fits ignores it', () => {
  const all = [{ x: 0, y: 0 }, { x: 4000, y: 2000 }, { x: 3700, y: 1700 }, { x: 3900, y: 1900 }]
  const home = [{ x: 3700, y: 1700 }, { x: 3900, y: 1900 }]
  const view = { w: 1000, h: 500 }
  for (const mode of ['fit-all', 'fit-focus']) {
    const opened = cameraTarget(mode, all, [], view, undefined, { minZ: 0.7, home })
    near(opened.z, 0.7, 1e-9)
    for (const p of home) {
      const x = p.x * opened.z + opened.tx
      const y = p.y * opened.z + opened.ty
      assert.ok(x >= 0 && x <= view.w && y >= 0 && y <= view.h, `${mode}: ${p.x}, ${p.y} is at ${x}, ${y} on screen`)
    }
  }
  // A home too big for minZ is shown whole, further out.
  const wide = [{ x: 0, y: 0 }, { x: 3000, y: 1000 }]
  near(cameraTarget('fit-all', [...all, ...wide], [], view, undefined, { minZ: 0.7, home: wide }).z, 1000 / 3000, 1e-9)
  // A sky that fits at minZ shows whole, wherever home is.
  const small = [{ x: 0, y: 0 }, { x: 400, y: 200 }]
  assert.deepEqual(cameraTarget('fit-all', small, [], view, undefined, { minZ: 0.7, home: [{ x: 400, y: 200 }] }), cameraTarget('fit-all', small, [], view, undefined, { minZ: 0.7 }))
})

test('where the camera goes: fit-all frames every star whatever the focus, fixed the whole plane', () => {
  const all = [{ x: 200, y: 300 }, { x: 1400, y: 800 }]
  const focus = [{ x: 200, y: 300 }, { x: 400, y: 420 }]
  const view = { w: 390, h: 600 }
  // Every star: 1200 x 500 in 350 x 560 after a 20 px margin each side, so 350 / 1200 = 0.2917, centred.
  const whole = cameraTarget('fit-all', all, focus, view, undefined, { margin: 20 })
  near(whole.z, 350 / 1200, 1e-9)
  near(whole.tx, 195 - 800 * whole.z, 1e-9)
  near(whole.ty, 300 - 550 * whole.z, 1e-9)
  const plane = cameraTarget('fixed', all, focus, view)
  near(plane.z, 0.24375, 1e-9) // 390 / 1600
  near(plane.tx, 0, 1e-9)
  near(plane.ty, 178.125, 1e-9)
})

test('fit-focus frames the focused stars, no closer than its cap times the whole sky', () => {
  const all = [{ x: 200, y: 300 }, { x: 1400, y: 800 }]
  const focus = [{ x: 200, y: 300 }, { x: 400, y: 420 }]
  const view = { w: 390, h: 600 }
  const capped = cameraTarget('fit-focus', all, focus, view, undefined, { margin: 20, focusZoom: 1.5 })
  near(capped.z, 1.5 * (350 / 1200), 1e-9) // 0.4375: the neighbours stay partly in view
  const free = cameraTarget('fit-focus', all, focus, view, undefined, { margin: 20 })
  near(free.z, 350 / 200, 1e-9) // uncapped it fills the screen: 1.75
  near(cameraTarget('fit-focus', all, focus, view, undefined, { margin: 20, maxZ: 1.1 }).z, 1.1, 1e-9)
  const none = cameraTarget('fit-focus', all, [], view, undefined, { margin: 20, focusZoom: 1.5 })
  near(none.z, 350 / 1200, 1e-9) // no focus: the whole sky
})

test('fit-focus shows the sky round the focus rather than empty space past its edge', () => {
  const all = [{ x: 200, y: 300 }, { x: 1400, y: 800 }]
  const view = { w: 390, h: 600 }
  // A constellation at the sky's left edge: centred, the screen would show 300 units of nothing to its left. Instead
  // the sky's edge (its first star, 20 px in) meets the screen's, and the rest of the screen shows the neighbours.
  const edge = cameraTarget('fit-focus', all, [{ x: 200, y: 300 }, { x: 400, y: 420 }], view, undefined, { margin: 20, focusZoom: 1.5 })
  near(edge.tx + 200 * edge.z, 20, 1e-9)
  // Up and down the whole sky fits, so it sits in the middle: its middle (y 550) at the screen's (300).
  near(edge.ty + 550 * edge.z, 300, 1e-9)
  // A constellation in the middle of a sky wider than the screen stays centred.
  const wide = [{ x: 0, y: 300 }, { x: 1600, y: 800 }]
  const mid = cameraTarget('fit-focus', wide, [{ x: 700, y: 500 }, { x: 900, y: 600 }], view, undefined, { margin: 20, focusZoom: 1.5 })
  near(mid.tx + 800 * mid.z, 195, 1e-9)
})

test("on a phone an empty constellation's region stays in view, though it lies past every star", () => {
  // The review's case: stars only in the first region; in front, the second subject's region, with no stars yet.
  const view = { w: 390, h: 780 }
  const inset = { top: 126, right: 8, bottom: 218, left: 8 }
  const all = [[250, 420], [330, 330], [420, 470], [560, 600], [700, 520], [380, 700], [520, 760], [640, 380]].map(([x, y]) => ({ x, y }))
  for (const region of [{ cx: 1180, cy: 300, r: 280 }, { cx: 1510, cy: 100, r: 120 }]) {
    const focus = [{ x: region.cx - region.r * 0.6, y: region.cy - region.r * 0.6 }, { x: region.cx + region.r * 0.6, y: region.cy + region.r * 0.6 }]
    const cam = cameraTarget('fit-focus', all, focus, view, inset, { margin: 28, maxZ: 1.1, focusZoom: 1.5 })
    for (const p of [...focus, { x: region.cx, y: region.cy }]) {
      const sx = cam.tx + p.x * cam.z
      const sy = cam.ty + p.y * cam.z
      assert.ok(sx >= inset.left - 1e-6 && sx <= view.w - inset.right + 1e-6 && sy >= inset.top - 1e-6 && sy <= view.h - inset.bottom + 1e-6,
        `region at ${region.cx},${region.cy}: ${p.x},${p.y} lands at ${sx.toFixed(0)},${sy.toFixed(0)}`)
    }
  }
})

test('fit-focus keeps what it frames in view, whatever the sky, the focus and the screen', () => {
  const rnd = seeded(77)
  for (let trial = 0; trial < 1500; trial++) {
    const all = Array.from({ length: 1 + Math.floor(rnd() * 40) }, () => ({ x: 60 + rnd() * 1480, y: 60 + rnd() * 880 }))
    // Either some of the sky's stars, or a region anywhere on the plane (a constellation with none yet).
    const focus = rnd() < 0.5
      ? all.filter(() => rnd() < 0.3).slice(0, 12)
      : (() => { const cx = rnd() * 1600, cy = rnd() * 1000, r = 80 + rnd() * 250; return [{ x: cx - r * 0.6, y: cy - r * 0.6 }, { x: cx + r * 0.6, y: cy + r * 0.6 }] })()
    if (!focus.length) continue
    const view = { w: 320 + rnd() * 1200, h: 480 + rnd() * 500 }
    const inset = { top: rnd() * view.h * 0.2, right: rnd() * view.w * 0.25, bottom: rnd() * view.h * 0.3, left: rnd() * 30 }
    const cam = cameraTarget('fit-focus', all, focus, view, inset, { margin: rnd() * 60, maxZ: 1.1, focusZoom: 1 + rnd() * 2 })
    for (const p of focus) {
      const sx = cam.tx + p.x * cam.z
      const sy = cam.ty + p.y * cam.z
      assert.ok(sx >= inset.left - 1e-6 && sx <= view.w - inset.right + 1e-6 && sy >= inset.top - 1e-6 && sy <= view.h - inset.bottom + 1e-6,
        `trial ${trial}: ${p.x.toFixed(0)},${p.y.toFixed(0)} lands at ${sx.toFixed(1)},${sy.toFixed(1)}`)
    }
  }
})

test('arrow keys go to the nearest star that way, the straightest first', () => {
  const stars = [[1, 500, 500], [2, 600, 500], [3, 560, 420], [4, 400, 520], [5, 520, 640], [6, 900, 510]].map(([id, x, y]) => ({ id, x, y }))
  // 2 and 3 are both 100 away from 1, but 2 is straight to the right.
  assert.equal(nearestInDirection(stars, 1, 'right'), 2)
  assert.equal(nearestInDirection(stars, 1, 'left'), 4)
  assert.equal(nearestInDirection(stars, 1, 'up'), 3)
  assert.equal(nearestInDirection(stars, 1, 'down'), 5)
  assert.equal(nearestInDirection(stars, 6, 'right'), null)
  assert.equal(nearestInDirection(stars, 99, 'right'), null)
})

test('a star barely ahead but far to the side is not that way: the nearest in a 45-degree cone wins', () => {
  // 2 is 10 ahead and 20 to the side: outside the cone, though nearer. 3 is straight ahead.
  const stars = [[1, 500, 500], [2, 510, 520], [3, 700, 500]].map(([id, x, y]) => ({ id, x, y }))
  assert.equal(nearestInDirection(stars, 1, 'right'), 3)
  // With nothing in the cone, the nearest anywhere that way.
  assert.equal(nearestInDirection(stars.slice(0, 2), 1, 'right'), 2)
})

test('the reading order: the constellation in front alone, top to bottom; else constellation by constellation', () => {
  const stars = [[1, 1, 500, 400], [2, 2, 100, 100], [3, 1, 200, 300], [4, 2, 50, 100], [5, 1, 900, 300]].map(([id, subjectId, x, y]) => ({ id, subjectId, x, y }))
  assert.deepEqual(readingOrder(stars, [2, 1], null).map(s => s.id), [4, 2, 3, 5, 1])
  assert.deepEqual(readingOrder(stars, [2, 1], 1).map(s => s.id), [3, 5, 1])
})

test("the map's keys: arrows by direction, Page Down and Page Up through the reading order, Home and End to its ends", () => {
  const order = [{ id: 5, x: 100, y: 100 }, { id: 3, x: 300, y: 120 }, { id: 9, x: 200, y: 400 }]
  assert.equal(mapKeyTarget(order, 3, 'PageDown'), 9)
  assert.equal(mapKeyTarget(order, 3, 'PageUp'), 5)
  assert.equal(mapKeyTarget(order, 9, 'PageDown'), null)
  assert.equal(mapKeyTarget(order, 5, 'PageUp'), null)
  assert.equal(mapKeyTarget(order, 3, 'Home'), 5)
  assert.equal(mapKeyTarget(order, 3, 'End'), 9)
  assert.equal(mapKeyTarget(order, 5, 'ArrowRight'), 3)
  assert.equal(mapKeyTarget(order, 9, 'ArrowUp'), 3)
  assert.equal(mapKeyTarget(order, 5, 'Enter'), undefined) // not the map's to handle
})

test("every star is reachable from the map's one Tab stop, on skies placed as the server places them", () => {
  const KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End']
  const unreached = order => {
    const seen = new Set([order[0].id])
    const queue = [order[0].id]
    while (queue.length) {
      const id = queue.shift()
      for (const key of KEYS) {
        const next = mapKeyTarget(order, id, key)
        if (next != null && !seen.has(next)) { seen.add(next); queue.push(next) }
      }
    }
    return order.filter(s => !seen.has(s.id)).length
  }
  for (const [subjects, per] of [[3, 10], [3, 20], [9, 10], [1, 60]]) {
    for (let seed = 1; seed <= 8; seed++) {
      const stars = []
      const regions = Array.from({ length: subjects }, (_, i) => ({ subjectId: i, ...subjectSlot(i) }))
      for (let i = 0; i < subjects; i++) {
        for (let k = 0; k < per; k++) {
          const p = placeStar(subjectSlot(i), stars, seed * 7919 + stars.length + 1, { subjectId: i, regions })
          stars.push({ id: stars.length + 1, subjectId: i, x: p.x, y: p.y })
        }
      }
      const ids = Array.from({ length: subjects }, (_, i) => i)
      assert.equal(unreached(readingOrder(stars, ids, null)), 0, `${subjects} x ${per}, seed ${seed}: the whole sky`)
      for (const focus of ids) assert.equal(unreached(readingOrder(stars, ids, focus)), 0, `${subjects} x ${per}, seed ${seed}: constellation ${focus}`)
    }
  }
})

// ---------- words ----------

test('each stage has its name, and the verb that heals it', () => {
  const rows = [
    ['new', 'Not lit yet', 'Light it'], ['shining', 'Shining', 'Test it'], ['cooling', 'Cooling', 'Heal it'],
    ['giant', 'Red giant', 'Heal it'], ['dying', 'Dying', 'Heal it'], ['nova', 'Supernova', 'Reignite it'],
    ['remnant', 'Remnant', 'Reignite it'],
  ]
  for (const [stage, name, verb] of rows) {
    assert.equal(stageLabel(stage), name)
    assert.equal(verbFor(stage), verb)
  }
  assert.equal(verbFor('dying', 'Bellman-Ford'), 'Heal Bellman-Ford')
  assert.equal(verbFor('new', 'Heaps'), 'Light Heaps')
  assert.equal(verbFor('remnant', 'Network flow'), 'Reignite Network flow')
})

test('a stretch of days in words', () => {
  const rows = [[0.4, 'less than a day'], [1.2, 'about a day'], [1.6, 'about 2 days'], [13.4, 'about 13 days'], [13.6, 'about 2 weeks'],
    [20.6, 'about 3 weeks'], [52, 'about 7 weeks'], [53, 'about 2 months'], [90, 'about 3 months']]
  for (const [days, words] of rows) assert.equal(aboutDays(days), words, `${days} days`)
})

test('how long ago, by the calendar', () => {
  const rows = [
    [new Date(2026, 11, 15, 0, 5).getTime(), 'today'], [new Date(2026, 11, 14, 23, 55).getTime(), 'yesterday'],
    [NOW - 2 * DAY, '2 days ago'], [NOW - 20 * DAY, '20 days ago'], [NOW - 21 * DAY, '3 weeks ago'],
    [NOW - 55 * DAY, '8 weeks ago'], [NOW - 70 * DAY, '2 months ago'],
  ]
  for (const [at, words] of rows) assert.equal(agoText(at, NOW), words)
})

test("a star's countdown, as the card says it (the mockup's lines) and as a label says it", () => {
  const rows = [
    [state('new'), 'Not lit yet. Test it once to light it.', ''],
    [state('shining', { life: 0.9, brightFor: 20.6, daysLeft: 25 }), 'Bright for about 3 more weeks', 'bright for about 3 more weeks'],
    [state('shining', { life: 0.8, brightFor: 13.6, daysLeft: 30 }), 'Bright for about 2 more weeks', 'bright for about 2 more weeks'],
    [state('shining', { life: 0.95, brightFor: 60, daysLeft: 90, lifeDays: 130 }), 'Bright for about 2 more months', 'bright for about 2 more months'],
    [state('cooling', { life: 0.6, brightFor: 2.2, daysLeft: 12 }), 'Starting to cool. Bright for about 2 more days', 'bright for about 2 more days'],
    [state('cooling', { life: 0.55, brightFor: 1.2, daysLeft: 11 }), 'Starting to cool. Bright for about one more day', 'bright for about one more day'],
    [state('cooling', { life: 0.52, brightFor: 0.4, daysLeft: 10 }), 'Starting to cool. Bright for less than a day', 'bright for less than a day'],
    [state('giant', { life: 0.4, brightFor: 0, daysLeft: 9 }), 'Swelling. Goes supernova in about 9 days', 'goes supernova in 9 days'],
    [state('dying', { life: 0.1, brightFor: 0, daysLeft: 2 }), 'Goes supernova in about 2 days', 'goes supernova in 2 days'],
    [state('dying', { life: 0.05, brightFor: 0, daysLeft: 1 }), 'Goes supernova tomorrow', 'goes supernova tomorrow'],
    [state('dying', { life: 0.01, brightFor: 0, daysLeft: 0 }), 'Goes supernova today', 'goes supernova today'],
    [state('dying', { life: 0.2, brightFor: 0, daysLeft: 15, lifeDays: 75 }), 'Goes supernova in about 2 weeks', 'goes supernova in about 2 weeks'],
    [state('nova', { novaAt: new Date(2026, 11, 15, 3).getTime() }), 'Went supernova today', 'went supernova today'],
    [state('nova', { novaAt: new Date(2026, 11, 14, 22).getTime() }), 'Went supernova yesterday', 'went supernova yesterday'],
    [state('remnant', { novaAt: NOW - 9 * DAY, fade: 0.3 }), 'Went supernova 9 days ago. Fading.', 'went supernova 9 days ago'],
    [state('remnant', { novaAt: NOW - 23 * DAY, fade: 1 }), 'Went supernova 3 weeks ago. Fading.', 'went supernova 3 weeks ago'],
  ]
  for (const [star, card, label] of rows) {
    assert.equal(countdownText(star, NOW), card, `${star.stage} card`)
    assert.equal(countdownText(star, NOW, { short: true }), label, `${star.stage} label`)
  }
})

test("a star button's name for a screen reader: the topic, its stage and its countdown", () => {
  assert.equal(starAriaLabel('Bellman-Ford', state('dying', { life: 0.1, daysLeft: 2 }), NOW), 'Bellman-Ford, dying, goes supernova in 2 days')
  assert.equal(starAriaLabel('Heaps', state('new'), NOW), 'Heaps, not lit yet')
  assert.equal(starAriaLabel('Hashing', state('shining', { life: 0.9, brightFor: 9.6 }), NOW), 'Hashing, shining, bright for about 10 more days')
})

test("a constellation's next exam in words: today, tomorrow, or how many days and the day itself", () => {
  assert.equal(examText('2026-12-15', NOW), 'Exam today')
  assert.equal(examText('2026-12-16', NOW), 'Exam tomorrow')
  assert.equal(examText('2027-01-14', NOW), 'Exam in 30 days, Thursday 14 January')
  assert.equal(examText(null, NOW), 'No exam in Tidal yet')
})

test("the sky's size in words, as the mockup counts it", () => {
  assert.equal(skyCountText(28, 3), '28 topics in 3 constellations')
  assert.equal(skyCountText(1, 1), '1 topic in 1 constellation')
  assert.equal(skyCountText(0, 0), 'No topics yet')
})

test('what a screen reader hears as the view changes, one full stop to each sentence', () => {
  const heaps = { ...skyStar(1, 'new'), name: 'Heaps' }
  // Its countdown already says its stage: said once.
  assert.equal(viewAnnouncement(heaps, null, [heaps], NOW), 'Heaps: not lit yet. Test it once to light it.')
  const flow = { ...skyStar(2, 'remnant', { novaAt: NOW - 9 * DAY }), name: 'Network flow' }
  assert.equal(viewAnnouncement(flow, null, [flow], NOW), 'Network flow: remnant. Went supernova 9 days ago. Fading.')
  const bf = { ...skyStar(3, 'dying', { daysLeft: 2, life: 0.1 }), name: 'Bellman-Ford' }
  assert.equal(viewAnnouncement(bf, null, [bf], NOW), 'Bellman-Ford: dying. Goes supernova in about 2 days.')
  // A supernova's countdown names its stage already, so "supernova" is said once.
  const tries = { ...skyStar(4, 'nova', { novaAt: NOW - 2 * DAY }), name: 'Tries' }
  assert.equal(viewAnnouncement(tries, null, [tries], NOW), 'Tries: went supernova 2 days ago.')
  const sub = { id: 1, code: 'CSC2032', name: 'Algorithms', colour: '#45e6cf', examDate: null, gone: false, sky: { cx: 0, cy: 0, r: 1 } }
  assert.equal(viewAnnouncement(null, sub, [bf, heaps], NOW), 'Showing CSC2032 Algorithms. 1 in trouble, 1 not lit.')
  assert.equal(viewAnnouncement(null, { ...sub, name: '' }, [], NOW), 'Showing CSC2032. No stars here yet.')
  assert.equal(viewAnnouncement(null, null, [bf], NOW), 'Showing all constellations.')
})

test('a constellation counted as bright, in trouble, lost and not lit, in words without the empty parts', () => {
  const stars = ['shining', 'shining', 'cooling', 'giant', 'dying', 'nova', 'remnant', 'new', 'new'].map((stage, i) => skyStar(i + 1, stage))
  const counts = skyCounts(stars)
  assert.equal(counts.bright, 3)
  assert.equal(counts.trouble, 2)
  assert.equal(counts.lost, 2)
  assert.equal(counts.notLit, 2)
  assert.equal(counts.total, 9)
  assert.equal(counts.byStage.new, 2)
  assert.equal(counts.byStage.dying, 1)
  assert.equal(countsText(counts), '3 bright, 2 in trouble, 2 lost, 2 not lit')
  assert.equal(countsText(skyCounts([skyStar(1, 'shining')])), '1 bright')
  assert.equal(countsText(skyCounts([skyStar(1, 'giant'), skyStar(2, 'new')])), '1 in trouble, 1 not lit')
})

test('the stars that need attention: dying soonest gone first, then supernovas newest first, then red giants soonest first', () => {
  const stars = [
    skyStar(1, 'dying', { life: 0.2, lifeDays: 20 }), // 4 days left
    skyStar(2, 'dying', { life: 0.1, lifeDays: 20 }), // 2 days left
    skyStar(3, 'nova', { novaAt: NOW - 30 * HOUR }),
    skyStar(4, 'nova', { novaAt: NOW - 2 * HOUR }),
    skyStar(5, 'giant', { life: 0.45, lifeDays: 20 }),
    skyStar(6, 'giant', { life: 0.3, lifeDays: 20 }),
    skyStar(7, 'remnant', { novaAt: NOW - 9 * DAY }),
    skyStar(8, 'shining', { life: 0.9 }),
    skyStar(9, 'new'),
  ]
  assert.deepEqual(needYou(stars).map(s => s.id), [2, 1, 4, 3, 6, 5])
})

test('the star to do next: one that needs attention, else a lost one, else one not lit, else the bright one that fades first', () => {
  const living = [skyStar(1, 'shining', { life: 0.95 }), skyStar(2, 'cooling', { life: 0.55 }), skyStar(3, 'shining', { life: 0.8 })]
  assert.equal(nextStar([...living, skyStar(4, 'new'), skyStar(5, 'giant', { life: 0.4 })]).id, 5)
  assert.equal(nextStar([...living, skyStar(4, 'new'), skyStar(6, 'remnant', { novaAt: NOW - 9 * DAY })]).id, 6)
  assert.equal(nextStar([...living, skyStar(7, 'new'), skyStar(4, 'new')]).id, 4, 'the first made of those not lit')
  assert.equal(nextStar(living).id, 2)
  assert.equal(nextStar([]), null)
})

// ---------- what to do next, before an exam ----------

const december = (day, hour = 9, minute = 30) => new Date(2026, 11, day, hour, minute).getTime()
/** What to do next: the star's number, and the exam it is for as [code, days], or null for no exam. */
const picked = (stars, subjects, now = NOW) => {
  const up = nextUp(stars, subjects, now)
  return up && [up.star.id, up.exam && [up.exam.code, up.exam.days]]
}

test('in the two weeks before an exam its stars come first, whatever else is closer to going out', () => {
  const stars = [skyStar(1, 'dying', { life: 0.02 }, 1), skyStar(2, 'giant', { life: 0.45 }, 2), skyStar(3, 'new', {}, 3)]
  const history = subject(1, 'History', '')
  const ai = subject(2, 'AI', '', { examAt: december(20) })
  assert.deepEqual(picked(stars, [history, ai]), [2, ['AI', 5]])
  assert.deepEqual(picked(stars, [history, subject(3, 'Space', '', { examAt: december(20) })]), [3, ['Space', 5]], 'one not lit yet as well')
  assert.deepEqual(picked(stars, [history, subject(2, 'AI', '')]), [1, null], 'with no exam, the most urgent')
  assert.deepEqual(picked(stars, [history, ai, subject(4, 'Empty', '', { examAt: december(16) })]), [2, ['AI', 5]], 'an exam with no stars has none to put first')
  assert.equal(picked([], [ai]), null)
})

test('two weeks is by the calendar: an exam on the 29th counts from the first minute of the 15th until it is over', () => {
  const stars = [skyStar(1, 'dying', { life: 0.02 }, 1), skyStar(2, 'new', {}, 2)]
  const first = (now, examAt) => picked(stars, [subject(1, 'History', ''), subject(2, 'AI', '', { examAt })], now)
  assert.deepEqual(first(december(14, 23, 59), december(29)), [1, null])
  assert.deepEqual(first(december(15, 0, 1), december(29)), [2, ['AI', 14]])
  assert.deepEqual(first(december(15, 0, 1), december(29, 23, 30)), [2, ['AI', 14]], 'late in the evening too')
  assert.deepEqual(first(december(28, 23, 59), december(29)), [2, ['AI', 1]])
  assert.deepEqual(first(december(29, 8), december(29)), [2, ['AI', 0]])
  // The server sends an exam until it is over, so one under way, even past midnight, is still today's.
  assert.deepEqual(first(december(29, 10), december(29)), [2, ['AI', 0]])
  assert.deepEqual(first(december(30, 0, 30), december(29, 23)), [2, ['AI', 0]])
  // Across the clocks going forward (28 March 2027), a day of 23 hours.
  const spring = (month, day) => new Date(2027, month, day, 12).getTime()
  assert.deepEqual(first(spring(2, 20), spring(3, 3)), [2, ['AI', 14]])
  assert.deepEqual(first(spring(2, 19), spring(3, 3)), [1, null])
})

test('the nearest exam first, the morning one ahead of the afternoon one of the same day', () => {
  const stars = [skyStar(1, 'dying', { life: 0.02 }, 1), skyStar(2, 'new', {}, 2), skyStar(3, 'new', {}, 3)]
  const afternoon = subject(2, 'AI', '', { examAt: december(20, 14, 0) })
  const morning = subject(3, 'Space', '', { examAt: december(20, 9, 30) })
  const sooner = subject(1, 'History', '', { examAt: december(19, 16, 0) })
  for (const subjects of [[afternoon, morning], [morning, afternoon]]) assert.deepEqual(picked(stars, subjects), [3, ['Space', 5]])
  for (const subjects of [[afternoon, sooner, morning], [sooner, morning, afternoon]]) assert.deepEqual(picked(stars, subjects), [1, ['History', 4]])
})

test('an exam leads until all its stars are bright, then the next exam does, then the whole sky', () => {
  let stars = [
    skyStar(1, 'shining', { life: 0.9 }, 1), skyStar(2, 'cooling', { life: 0.6 }, 1), skyStar(3, 'new', {}, 1), skyStar(4, 'new', {}, 1),
    skyStar(5, 'remnant', { novaAt: NOW - 9 * DAY }, 1), skyStar(6, 'giant', { life: 0.4 }, 1), skyStar(7, 'nova', { novaAt: NOW - HOUR }, 1), skyStar(8, 'dying', { life: 0.2 }, 1),
    skyStar(9, 'new', {}, 2), skyStar(10, 'giant', { life: 0.3 }, 2),
    skyStar(11, 'dying', { life: 0.01 }, 3), skyStar(12, 'cooling', { life: 0.51 }, 3), skyStar(13, 'new', {}, 3),
  ]
  const subjects = [subject(3, 'History', ''), subject(2, 'Space', '', { examAt: december(22) }), subject(1, 'AI', '', { examAt: december(20) })]
  // Each star is tested in turn with every point got, and shines.
  const order = []
  for (let i = 0; i < 10; i++) {
    const [id, exam] = picked(stars, subjects)
    order.push([id, exam?.[0] ?? null])
    stars = stars.map(s => (s.id === id ? { ...s, star: state('shining', { life: 1 }) } : s))
  }
  assert.deepEqual(order, [
    [8, 'AI'], [7, 'AI'], [6, 'AI'], [5, 'AI'], [3, 'AI'], [4, 'AI'], [10, 'Space'], [9, 'Space'],
    [11, null], [13, null],
  ])
  // Every star bright: testing them again starts with the exams' own, the faintest of them first.
  assert.deepEqual(picked(stars, subjects), [2, ['AI', 5]])
  assert.deepEqual(picked(stars.filter(s => s.subjectId !== 1), subjects), [9, ['Space', 7]])
  assert.deepEqual(picked(stars, subjects.map(s => ({ ...s, examAt: null }))), [12, null])
})

test("after a sitting the server offers the star the page would put first, whenever one needs doing", () => {
  const random = seeded(20261225)
  const seen = { exam: 0, urgent: 0, nothing: 0 }
  for (let i = 0; i < 4000; i++) {
    const subjects = [1, 2, 3].map(id => subject(id, `Subject ${id}`, '', { examAt: random() < 0.4 ? null : NOW + Math.round((random() * 20 - 0.1) * DAY) }))
    const stars = Array.from({ length: Math.floor(random() * 7) }, (_, n) => skyStar(
      n + 1, STAGES[Math.floor(random() * STAGES.length)], { life: random(), lifeDays: 5 + random() * 100, novaAt: NOW - random() * 20 * DAY }, 1 + Math.floor(random() * 3),
    ))
    const page = nextUp(stars, subjects, NOW)
    const doing = page && !['shining', 'cooling'].includes(page.star.star.stage) && (page.exam || needYou([page.star]).length) ? page : null
    const server = nextToDo(stars, subjects, NOW)
    assert.deepEqual(server && [server.item.id, server.exam], doing && [doing.star.id, doing.exam], JSON.stringify({ i, subjects, stars }))
    seen[!doing ? 'nothing' : doing.exam ? 'exam' : 'urgent'] += 1
  }
  for (const [kind, n] of Object.entries(seen)) assert.ok(n > 400, `only ${n} skies of 4000 had ${kind}`)
})

test('why a star comes first, in words', () => {
  assert.equal(examSoonText({ code: 'CSC2032', days: 14 }), 'CSC2032 exam in 14 days')
  assert.equal(examSoonText({ code: 'CSC2032', days: 2 }), 'CSC2032 exam in 2 days')
  assert.equal(examSoonText({ code: 'CSC2032', days: 1 }), 'CSC2032 exam tomorrow')
  assert.equal(examSoonText({ code: 'World War II', days: 0 }), 'World War II exam today')
})

// ---------- colours ----------

// WCAG contrast, worked out here rather than taken from the code under test.
const luminance = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (hi + 0.05) / (lo + 0.05)
}

test("a subject's colour is kept for text when it reads on the night, and lightened just enough when it doesn't", () => {
  for (const colour of ['#45e6cf', '#56e896', '#b592ff', '#ff6a45']) assert.equal(readableColour(colour), colour)
  for (const colour of ['#1a237e', '#3b0a45', '#000000', '#5b2d8c']) {
    const text = readableColour(colour)
    assert.match(text, /^#[0-9a-f]{6}$/)
    // On the night as look A draws it (#0b1030, 17 December).
    assert.ok(contrast(text, '#0b1030') >= 4.5, `${colour} became ${text}, contrast ${contrast(text, '#0b1030').toFixed(2)}`)
    assert.ok(contrast(text, '#0b1030') < 6.5, `${colour} became ${text}, lightened further than it needed`)
  }
  assert.equal(readableColour('red'), '#a3a8cf') // not a colour Tidal sends: the dim text colour
})

// ---------- Tonight's window: larger labels and codes alone ----------

test('labels made larger: names by the scale, the lines under them and the codes by half as much', () => {
  const big = scaleLabels(TYPE, 1.3)
  near(big.name, 18.2, 1e-9)
  near(big.nameLine, 22.1, 1e-9)
  near(big.maxW, 247, 1e-9)
  near(big.sub, 13.8, 1e-9)
  near(big.subLine, 17.25, 1e-9)
  near(big.code, 17.25, 1e-9)
  near(big.codeLine, 21.85, 1e-9)
  assert.deepEqual(scaleLabels(TYPE, 1), TYPE)
})

test('tags of codes alone: a constellation is named by its code, whole, or waits for room; none names nothing', () => {
  const args = { subjects: [subject(1, 'CSC2032', 'Algorithm Design and Analysis')], stars: [placed(11, 1, 300, 330, 'shining')] }
  const code = layoutOf({ ...args, tags: 'code' }).names
  // 'CSC2032' at 15 px is 52.5 wide: 53, then 4 to spare.
  assert.deepEqual(code.map(n => [n.code, n.name, n.w]), [['CSC2032', '', 57]])
  // With room for less than its code (42 px), a code alone waits rather than being cut short.
  const narrow = { ...args, inset: { top: 0, right: 1280, bottom: 0, left: 0 } }
  assert.equal(layoutOf({ ...narrow, tags: 'code' }).names.length, 0)
  const none = layoutOf({ ...args, tags: 'none' })
  assert.deepEqual(none.names, [])
  assert.equal(none.labels.get(11).side, 'below')
})

test('with larger labels and codes alone, across random skies no two labels overlap, none covers a name and all stay in bounds', () => {
  const rnd = seeded(47)
  const stages = ['new', 'shining', 'cooling', 'giant', 'dying', 'nova', 'remnant']
  const big = scaleLabels(TYPE, 1.3)
  for (let trial = 0; trial < 300; trial++) {
    const subjects = Array.from({ length: 1 + Math.floor(rnd() * 9) }, (_, i) => subject(i + 1, `CSC20${i}${i}`, 'Some module name'))
    const stars = Array.from({ length: 3 + Math.floor(rnd() * 60) }, (_, i) => placed(100 + i, 1 + Math.floor(rnd() * subjects.length),
      60 + rnd() * 1480, 60 + rnd() * 880, stages[Math.floor(rnd() * stages.length)], { daysLeft: 3, life: 0.1, novaAt: NOW - HOUR }))
    const z = 0.45 + rnd() * 0.3
    const view = { w: 1600 * z, h: 1000 * z }
    const mode = rnd() < 0.5 ? 'urgent' : 'all'
    const { labels, names } = layoutOf({ subjects, stars, mode, tags: 'code', type: big, cam: { tx: 0, ty: 0, z }, view })
    const boxes = [...labels.values()].map(l => l.box)
    const nameBoxes = names.map(n => ({ x: n.x, y: n.y - big.codeLine / z, w: n.w / z, h: big.codeLine / z }))
    const bounds = { x: 0, y: 0, w: view.w / z, h: view.h / z }
    for (let i = 0; i < boxes.length; i++) {
      assert.ok(inside(boxes[i], bounds), `trial ${trial}: a label leaves the window`)
      for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlaps(boxes[i], boxes[j]), `trial ${trial}: two labels overlap`)
      for (const n of nameBoxes) assert.ok(!overlaps(boxes[i], n), `trial ${trial}: a label covers a name`)
    }
    for (let i = 0; i < nameBoxes.length; i++) {
      for (let j = i + 1; j < nameBoxes.length; j++) assert.ok(!overlaps(nameBoxes[i], nameBoxes[j]), `trial ${trial}: two names overlap`)
    }
  }
})

test('how many stars need attention, as the sky card and Tonight say it', () => {
  assert.equal(needYouText(1), '1 star needs you')
  assert.equal(needYouText(7), '7 stars need you')
})

test("the constellation lines keep the width they had at rest while the camera moves, and take the new one once it settles", () => {
  // Pages I1: nothing inside the moving world is drawn again each frame; the lines snap sharp at the end, as the stars do.
  assert.equal(lineZoom(null, 0.8, false), 0.8)
  assert.equal(lineZoom(null, 0.8, true), 0.8, 'the first camera is taken as it is, moving or not')
  assert.equal(lineZoom(0.8, 1.6, true), 0.8, 'an ease or a pinch under way keeps the width it had at rest')
  assert.equal(lineZoom(0.8, 1.6, false), 1.6, 'settled, the lines are drawn for the new zoom')
})

// ---------- the key: what each stage means, and what to do about it ----------

test("the key goes through a star's life in order, every stage once, as the star model has them", () => {
  assert.deepEqual(LIFE_ORDER, ['new', 'shining', 'cooling', 'giant', 'dying', 'nova', 'remnant'])
  assert.deepEqual([...LIFE_ORDER].sort(), [...STAGES].sort())
})

test('each stage says in plain words what it means and what to do about it', () => {
  assert.deepEqual(LIFE_ORDER.map(s => [stageLabel(s), stageMeans(s), stageToDo(s)]), [
    ['Not lit yet', 'Never tested', 'Test it to light it'],
    ['Shining', 'Remembered', 'Nothing to do yet'],
    ['Cooling', 'Starting to fade', 'Test it soon'],
    ['Red giant', 'Fading fast', 'Test it to heal it'],
    ['Dying', 'Nearly forgotten', 'Test it now'],
    ['Supernova', 'Forgotten', 'Test it to reignite it'],
    ['Remnant', 'Forgotten a while ago', 'Test it to reignite it'],
  ])
})

// ---------- look A: flat shapes ----------

test("a star's sparkle is look A's flat four-point shape: points r out, sides curving in to r * k", () => {
  assert.equal(sparkle(20, 0.22), 'M0 -20Q4.4 -4.4 20 0Q4.4 4.4 0 20Q-4.4 4.4 -20 0Q-4.4 -4.4 0 -20Z')
  assert.equal(sparkle(11, 0.3), 'M0 -11Q3.3 -3.3 11 0Q3.3 3.3 0 11Q-3.3 3.3 -11 0Q-3.3 -3.3 0 -11Z', 'no float noise in the path')
})

test("in a wide sky every mark holds a size on screen, and its name keeps clear of it", () => {
  for (const [stage, { from, most, label, core }] of Object.entries(HOLD)) {
    assert.ok(from > 0 && from < 1 && most >= 1, stage)
    assert.ok(label >= core, stage)
    // Held at its largest, a mark's middle stays short of halfway to the nearest star it can have, 130 away.
    assert.ok(CORE_R[stage] * most <= 71, `${stage}: ${CORE_R[stage] * most}`)
  }
  const star = { id: 1, subjectId: 1, name: 'Heaps', x: 0, y: 0, star: { stage: 'shining', life: 0.9, lifeDays: 8 } }
  const at = z => skyLabels({
    stars: [star], subjects: [], focus: null, selected: null, mode: 'all', cam: { tx: 300, ty: 200, z }, view: { w: 600, h: 400 },
    type: { name: 14, nameLine: 17, sub: 12, subLine: 15, maxW: 190, code: 15, codeLine: 19, full: 12.5, fullLine: 16, tagW: 260 },
    measure: text => text.length * 7, now: 0, tags: 'none',
  }).labels.get(1)
  near(at(1).box.y, LABEL_R.shining + 4, 1e-9)
  near(at(0.2).box.y * 0.2, HOLD.shining.label + 4, 1e-9) // further out than its size in the sky would put it: 5.2 px
})
