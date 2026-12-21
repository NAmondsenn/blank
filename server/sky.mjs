// Where things sit in the sky. The sky has no edge: each subject has a region (a circle) on a grid that widens as
// subjects are added, and keeps it; each topic is a star placed once, as near its region's middle as the spacing
// allows, so that a constellation grows outwards from there and keeps a wide gap from the others, spreading further
// rather than closer together. Nothing moves once placed, so these only ever decide new positions.

// The view an empty sky shows, and the plane the sample sky (seed.mjs) was laid out on.
export const PLANE = { width: 1600, height: 1000, margin: 60 }

// Grid cells in the order subjects take them: ring by ring from the top left, wider than tall (two by two for four
// subjects, three by two for six), each ring row by row.
const CELL_X = 1300
const CELL_Y = 1100
const REGION_R = 450
const CELLS = []
for (let c = 0; c < 40; c++) for (let r = 0; r < 40; r++) CELLS.push({ c, r, ring: Math.max(c / 1.5, r) })
CELLS.sort((a, b) => a.ring - b.ring || a.r - b.r || a.c - b.c)

export function subjectSlot(i) {
  const { c, r } = CELLS[Math.min(i, CELLS.length - 1)]
  return { cx: 700 + c * CELL_X, cy: 600 + r * CELL_Y, r: REGION_R }
}

// The sample's regions: the plane's mockup three, then six smaller ones in the space they leave (top middle, top left,
// bottom middle, bottom left, the two right-hand corners), then a spiral round the middle. Its stars sit where the
// sample says (seed.mjs), so these stay as they were.
const SAMPLE_SLOTS = [
  { cx: 470, cy: 560, r: 330 }, { cx: 1180, cy: 300, r: 280 }, { cx: 1180, cy: 740, r: 280 },
  { cx: 760, cy: 160, r: 170 }, { cx: 200, cy: 150, r: 170 }, { cx: 800, cy: 890, r: 150 },
  { cx: 150, cy: 890, r: 130 }, { cx: 1510, cy: 100, r: 120 }, { cx: 1520, cy: 920, r: 110 },
]
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

export function sampleSlot(i) {
  if (i < SAMPLE_SLOTS.length) return { ...SAMPLE_SLOTS[i] }
  // Out from the middle in seven steps, turning by the golden angle, then round again: always on the plane.
  const k = i - SAMPLE_SLOTS.length
  const d = 150 + 36 * (k % 7)
  return { cx: Math.round(800 + 1.6 * d * Math.cos(k * GOLDEN_ANGLE)), cy: Math.round(500 + d * Math.sin(k * GOLDEN_ANGLE)), r: 130 }
}

export function lowestFreeSlot(used) {
  let i = 0
  while (used.has(i)) i++
  return i
}

const SPACING = 130 // between two stars of one constellation, at the least
const GAP = 240 // between two constellations' stars, at the least
const CANDIDATES = 80
// A constellation of n stars grows in a disc of GROWTH * SPACING * sqrt(n + 1) round its region's middle, and every
// subject keeps KEEP of its region's radius for itself, stars or none, so that a busy neighbour leaves it room.
const GROWTH = 0.62
const KEEP = 0.75
// The widths of the growth disc tried first, in the subject's own part of the sky and then beside it; past them the
// disc widens by FURTHER at a time until it finds room, which a sky with no edge always has.
const NEAR = [1, 1.2, 1.44, 1.73]
const FURTHER = 1.25

// A small seeded generator (mulberry32), so the same seed always gives the same star.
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

const nearest = (x, y, taken) => taken.reduce((d, p) => Math.min(d, Math.hypot(p.x - x, p.y - y)), Infinity)

// Of CANDIDATES seeded points in the disc, the one nearest the region's middle that keeps SPACING from the subject's
// own stars and GAP from every other subject's; with `claims`, only where the subject's claim is the strongest.
function nearestFree(region, r, own, others, claims, rnd) {
  let best = null
  for (let i = 0; i < CANDIDATES; i++) {
    const a = rnd() * 2 * Math.PI
    const d = r * Math.sqrt(rnd())
    const x = Math.round(region.cx + d * Math.cos(a))
    const y = Math.round(region.cy + d * Math.sin(a))
    if (nearest(x, y, others) < GAP || nearest(x, y, own) < SPACING) continue
    if (claims && !claims({ x, y })) continue
    const c = Math.hypot(x - region.cx, y - region.cy)
    if (!best || c < best.c) best = { x, y, c }
  }
  return best
}

/**
 * A new star's place: `region` is its subject's, `taken` every star already in the account's sky as { x, y, subjectId },
 * `regions` every subject's region in the sky as { subjectId, cx, cy, r }. Each subject claims the part of the sky where
 * its power distance (the distance to its middle squared, less the square of the disc it needs) is the least, the disc
 * being its growth disc or KEEP of its region's radius, whichever is wider. The star takes the first place found: in
 * its claim, then beside it, then further out.
 */
export function placeStar(region, taken, seed, { subjectId, regions = [] } = {}) {
  const rnd = seeded(seed)
  const own = []
  const others = []
  const count = new Map()
  for (const p of taken) {
    ;(p.subjectId === subjectId ? own : others).push(p)
    count.set(p.subjectId, (count.get(p.subjectId) ?? 0) + 1)
  }
  const need = (r, id) => Math.max(KEEP * r, GROWTH * SPACING * Math.sqrt((count.get(id) ?? 0) + 1))
  const power = (p, cx, cy, r, id) => (p.x - cx) ** 2 + (p.y - cy) ** 2 - need(r, id) ** 2
  const claims = p => {
    const mine = power(p, region.cx, region.cy, region.r, subjectId)
    return regions.every(o => o.subjectId === subjectId || power(p, o.cx, o.cy, o.r, o.subjectId) >= mine)
  }
  const growth = Math.max(SPACING, GROWTH * SPACING * Math.sqrt(own.length + 1))
  for (const claim of [true, false]) {
    for (const k of NEAR) {
      const best = nearestFree(region, growth * k, own, others, claim ? claims : null, rnd)
      if (best) return { x: best.x, y: best.y }
    }
  }
  for (let k = NEAR[NEAR.length - 1] * FURTHER; k < 1000; k *= FURTHER) {
    const best = nearestFree(region, growth * k, own, others, null, rnd)
    if (best) return { x: best.x, y: best.y }
  }
  return { x: region.cx, y: region.cy }
}
