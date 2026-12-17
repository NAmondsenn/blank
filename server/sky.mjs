// Where things sit in the sky: a 1600 x 1000 plane. Each subject has a region (a circle) from a fixed list of slots and
// keeps it; each topic is a star placed once in its subject's region, away from the stars already there. Nothing moves
// once placed, so these only ever decide new positions.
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

const ROOM = 90 // the spacing it aims for
const NEVER = 40 // closer than this never happens while the plane has room
const CANDIDATES = 40
const WIDENINGS = 4
// Stars in a subject past which its region, widened, is where its next star goes, as close as it must be: the scan of
// the whole plane costs its 13,261 points times every star there is, too much to run for each new star of a crowded
// subject (ruling R30).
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

// 40 seeded candidates in the region, keeping the one farthest from its nearest star; under 90 apart, the circle widens
// by 15% and it tries again, up to four times. Under 40 apart even then, the plane is scanned for room, unless the
// subject already has SCAN_UNTIL stars (`inSubject`).
export function placeStar(region, taken, seed, { inSubject = 0 } = {}) {
  const rnd = seeded(seed)
  let best = null
  let r = region.r
  for (let round = 0; round <= WIDENINGS; round++, r *= 1.15) {
    for (let i = 0; i < CANDIDATES; i++) {
      const p = candidate(region.cx, region.cy, r, rnd)
      if (!p) continue
      const d = nearest(p.x, p.y, taken)
      if (!best || d > best.d) best = { ...p, d }
    }
    if (best && best.d >= ROOM) break
  }
  if (!best || (best.d < NEVER && inSubject < SCAN_UNTIL)) best = scan(region, taken)
  return { x: best.x, y: best.y }
}
