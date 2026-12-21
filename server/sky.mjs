// Where things sit in the sky: a 1600 x 1000 plane. Each subject has a region (a circle) from a fixed list of slots and
// keeps it; each topic is a star placed once, as near its region's middle as its spacing allows, so that a constellation
// grows outwards from there and keeps a clear gap from the others. Nothing moves once placed, so these only ever decide
// new positions.
export const PLANE = { width: 1600, height: 1000, margin: 60 }

// The mockup's three, then six smaller ones in the space they leave (top middle, top left, bottom middle, bottom left,
// the two right-hand corners), then a spiral round the middle.
const SLOTS = [
  { cx: 470, cy: 560, r: 330 }, { cx: 1180, cy: 300, r: 280 }, { cx: 1180, cy: 740, r: 280 },
  { cx: 760, cy: 160, r: 170 }, { cx: 200, cy: 150, r: 170 }, { cx: 800, cy: 890, r: 150 },
  { cx: 150, cy: 890, r: 130 }, { cx: 1510, cy: 100, r: 120 }, { cx: 1520, cy: 920, r: 110 },
]
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

export function subjectSlot(i) {
  if (i < SLOTS.length) return { ...SLOTS[i] }
  // Out from the middle in seven steps, turning by the golden angle, then round again: always on the plane.
  const k = i - SLOTS.length
  const d = 150 + 36 * (k % 7)
  return { cx: Math.round(800 + 1.6 * d * Math.cos(k * GOLDEN_ANGLE)), cy: Math.round(500 + d * Math.sin(k * GOLDEN_ANGLE)), r: 130 }
}

export function lowestFreeSlot(used) {
  let i = 0
  while (used.has(i)) i++
  return i
}

const SPACING = 90 // the spacing a constellation aims for
const NEVER = 40 // closer than this never happens while the plane has room
const CANDIDATES = 80
// A constellation of n stars grows in a disc of GROWTH * SPACING * sqrt(n + 1) round its region's middle, and every
// subject keeps KEEP of its region's radius for itself, stars or none, so that a busy neighbour leaves it room.
const GROWTH = 0.62
const KEEP = 0.75
// Near before far: first in the subject's own part of the sky, then beside it, easing the spacing and then the gap to
// other constellations before a star goes far from its own. Widths are of the growth disc.
const NEAR = [
  { claim: true, gap: 130, rooms: [90, 78, 66, 56], widths: [1, 1.2, 1.44] },
  { claim: false, gap: 130, rooms: [90, 78, 66, 56], widths: [1, 1.2, 1.44] },
  { claim: false, gap: 100, rooms: [56, 48], widths: [1, 1.2, 1.44, 1.8] },
  { claim: false, gap: 80, rooms: [48, 44], widths: [1, 1.44, 2] },
]
const FAR = [{ claim: false, gap: 130, rooms: [90, 66], widths: [2.4, 3.2, 4.4] }]
// Stars in a subject past which a star that finds no room near it takes the best place in twice its growth disc, as
// close as it must be: the scan of the whole plane costs its 13,261 points times every star there is, too much to run
// for each new star of a crowded subject.
export const SCAN_UNTIL = 150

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

const { width: W, height: H, margin: M } = PLANE
const onPlane = (x, y) => x >= M && x <= W - M && y >= M && y <= H - M
const nearest = (x, y, taken) => taken.reduce((d, p) => Math.min(d, Math.hypot(p.x - x, p.y - y)), Infinity)

// A whole-number point inside the circle and the plane's margin; null when the circle hardly touches the plane.
function candidate(cx, cy, r, rnd) {
  for (let tries = 0; tries < 30; tries++) {
    const a = rnd() * 2 * Math.PI
    const d = r * Math.sqrt(rnd())
    const x = Math.round(cx + d * Math.cos(a))
    const y = Math.round(cy + d * Math.sin(a))
    if (onPlane(x, y)) return { x, y }
  }
  return null
}

// Last resort when the region and its widenings are full: the free point nearest the region on a grid over the plane.
function scan(region, taken) {
  let best = null
  for (let x = M; x <= W - M; x += 10) {
    for (let y = M; y <= H - M; y += 10) {
      const d = nearest(x, y, taken)
      const fromRegion = Math.hypot(x - region.cx, y - region.cy)
      const better = !best || (d >= NEVER ? best.d < NEVER || fromRegion < best.fromRegion : d > best.d)
      if (better) best = { x, y, d, fromRegion }
    }
  }
  return best
}

// The candidate in the disc nearest the region's middle that keeps `room` from the subject's own stars and `gap` from
// every other subject's; with `claim`, only where the subject's claim is the strongest (`claims`).
function nearestFree(region, r, own, others, room, gap, claims, rnd) {
  let best = null
  for (let i = 0; i < CANDIDATES; i++) {
    const p = candidate(region.cx, region.cy, r, rnd)
    if (!p || nearest(p.x, p.y, others) < gap || nearest(p.x, p.y, own) < room) continue
    if (claims && !claims(p)) continue
    const c = Math.hypot(p.x - region.cx, p.y - region.cy)
    if (!best || c < best.c) best = { ...p, c }
  }
  return best
}

/**
 * A new star's place: `region` is its subject's, `taken` every star already in the account's sky as { x, y, subjectId },
 * `regions` every subject's region in the sky as { subjectId, cx, cy, r }. Each subject claims the part of the sky where
 * its power distance (the distance to its middle squared, less the square of the disc it needs) is the least, the disc
 * being its growth disc or KEEP of its region's radius, whichever is wider. The passes (NEAR, then FAR) take the first
 * place they find; past them, the scan of the plane for the free point nearest the region, unless the subject already
 * has SCAN_UNTIL stars (`inSubject`), when it takes the place farthest from any star in twice its growth disc.
 */
export function placeStar(region, taken, seed, { inSubject = 0, subjectId, regions = [] } = {}) {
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
  for (const { claim, gap, rooms, widths } of inSubject < SCAN_UNTIL ? [...NEAR, ...FAR] : NEAR) {
    for (const room of rooms) {
      for (const k of widths) {
        const best = nearestFree(region, growth * k, own, others, room, gap, claim ? claims : null, rnd)
        if (best) return { x: best.x, y: best.y }
      }
    }
  }
  if (inSubject < SCAN_UNTIL) {
    const s = scan(region, taken)
    return { x: s.x, y: s.y }
  }
  let best = null
  for (let i = 0; i < CANDIDATES; i++) {
    const p = candidate(region.cx, region.cy, 2 * growth, rnd)
    if (!p) continue
    const d = nearest(p.x, p.y, taken)
    if (!best || d > best.d) best = { ...p, d }
  }
  return best ? { x: best.x, y: best.y } : { x: region.cx, y: region.cy }
}
