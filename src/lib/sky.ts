// The sky's pure helpers: where a constellation's lines run, where labels go so none collide, how the camera frames
// stars on a screen, and the words a star is described with. No DOM here, and only syntax TypeScript can simply erase:
// test/sky.test.mjs runs this file in Node with type stripping.
import type { ExamSoon, Stage, StarState } from './types'

const DAY = 86_400_000

/** What an empty sky shows, and the plane the made-up sky lies on. A sky's stars and regions may go past it (skyBounds). */
export const PLANE = { w: 1600, h: 1000 }

export type Point = { x: number; y: number }
export type Box = { x: number; y: number; w: number; h: number }
export type Size = { w: number; h: number }
export type Inset = { top: number; right: number; bottom: number; left: number }
/** Where the plane is on screen: the plane's (x, y) shows at (tx + x * z, ty + y * z), in CSS pixels. */
export type Camera = { tx: number; ty: number; z: number }

const NO_INSET: Inset = { top: 0, right: 0, bottom: 0, left: 0 }

// ---------- constellation lines ----------

export type Line = { subjectId: number; a: number; b: number }

/** Each subject's minimum spanning tree over its stars, by star id: n - 1 lines for n stars, none between subjects.
 * Prim's algorithm, quadratic in a constellation's size, which is a few dozen at most. Ties go to the earlier star. */
export function constellationLines(stars: readonly { id: number; subjectId: number; x: number; y: number }[]): Line[] {
  const bySubject = new Map<number, { id: number; x: number; y: number }[]>()
  for (const s of stars) {
    const list = bySubject.get(s.subjectId)
    if (list) list.push(s)
    else bySubject.set(s.subjectId, [s])
  }
  const lines: Line[] = []
  for (const [subjectId, list] of bySubject) {
    const n = list.length
    const joined = new Array<boolean>(n).fill(false)
    const nearest = new Array<number>(n).fill(Infinity)
    const via = new Array<number>(n).fill(-1)
    nearest[0] = 0
    for (let k = 0; k < n; k++) {
      let u = -1
      for (let i = 0; i < n; i++) if (!joined[i] && (u < 0 || nearest[i] < nearest[u])) u = i
      joined[u] = true
      if (via[u] >= 0) lines.push({ subjectId, a: list[via[u]].id, b: list[u].id })
      for (let v = 0; v < n; v++) {
        if (joined[v]) continue
        const d = Math.hypot(list[u].x - list[v].x, list[u].y - list[v].y)
        if (d < nearest[v]) {
          nearest[v] = d
          via[v] = u
        }
      }
    }
  }
  return lines
}

// ---------- labels ----------

export type LabelSide = 'below' | 'above' | 'right' | 'left' | 'below-right' | 'below-left' | 'above-right' | 'above-left'
export type LabelItem = {
  id: number
  x: number
  y: number
  /** How far from the star's centre its label keeps, in the plane: the size of its mark, so it grows when zoomed in. */
  r: number
  /** The label's size on screen, in CSS pixels: it stays that size at any zoom. */
  w: number
  h: number
  stage: Stage
  /** Among stars of the same stage, the smaller goes first: the one gone soonest. */
  tie?: number
}
export type PlacedLabel = { side: LabelSide; box: Box }
export type LabelOptions = {
  z: number
  selected?: number | null
  /** Screen pixels between a label and its star's mark. */
  gap?: number
  /** Screen pixels kept clear between two labels. */
  space?: number
  /** Boxes in the plane labels keep clear of: constellation names, and stars' bright middles. */
  obstacles?: readonly Box[]
  /** The box every label stays inside, in the plane. */
  bounds?: Box | null
}

const SIDES: LabelSide[] = ['below', 'above', 'right', 'left', 'below-right', 'below-left', 'above-right', 'above-left']
/** How far along a corner is from a star, of its label's distance straight out. */
const CORNER = 0.72
const LABEL_RANK: Partial<Record<Stage, number>> = { dying: 0, nova: 1, giant: 2 }
const stageRank = (stage: Stage) => LABEL_RANK[stage] ?? 3

const hits = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const within = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h
const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + 2 * by, h: b.h + 2 * by })
/** How much of `b` lies under `a`. */
const shared = (a: Box, b: Box) => (hits(a, b) ? (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * (Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)) : 0)

function sideBox(it: LabelItem, side: LabelSide, z: number, gap: number): Box {
  const w = it.w / z
  const h = it.h / z
  const g = gap / z
  if (side === 'below') return { x: it.x - w / 2, y: it.y + it.r + g, w, h }
  if (side === 'above') return { x: it.x - w / 2, y: it.y - it.r - g - h, w, h }
  if (side === 'right') return { x: it.x + it.r + g, y: it.y - h / 2, w, h }
  if (side === 'left') return { x: it.x - it.r - g - w, y: it.y - h / 2, w, h }
  const away = (it.r + g) * CORNER
  return { x: side.endsWith('right') ? it.x + away : it.x - away - w, y: side.startsWith('below') ? it.y + away : it.y - away - h, w, h }
}

/** Places star labels so that none overlap: the selected star first, then dying stars, supernovas, red giants and the
 * rest (the list's order within each). Each tries below its star, then above, right and left, then the corners, and takes
 * the first place clear of the labels placed so far, every obstacle and the bounds. So a name never covers a star: a label that fits nowhere is left out, and shows
 * once zoomed in far enough. The selected star's label always shows. Returns the shown labels by star id. */
export function placeLabels(items: readonly LabelItem[], opts: LabelOptions): Map<number, PlacedLabel> {
  const { z, selected = null, gap = 0, space = 0, obstacles = [], bounds = null } = opts
  const rank = (it: LabelItem) => (it.id === selected ? -1 : stageRank(it.stage))
  const order = [...items].sort((a, b) => rank(a) - rank(b) || (a.tie ?? 0) - (b.tie ?? 0))
  const apart = space / z / 2
  const placed = new Map<number, PlacedLabel>()
  const taken: Box[] = []
  for (const it of order) {
    let pick: PlacedLabel | null = null
    for (const side of SIDES) {
      const box = sideBox(it, side, z, gap)
      if (taken.some(t => hits(t, grow(box, apart))) || obstacles.some(o => hits(o, box)) || (bounds && !within(box, bounds))) continue
      pick = { side, box }
      break
    }
    if (!pick && it.id === selected) {
      // Nothing is placed before it, so only obstacles or the bounds can be in the way: keep to the bounds if it can.
      const side = SIDES.find(s => !bounds || within(sideBox(it, s, z, gap), bounds)) ?? 'below'
      pick = { side, box: sideBox(it, side, z, gap) }
    }
    if (!pick) continue
    placed.set(it.id, pick)
    taken.push(grow(pick.box, apart))
  }
  return placed
}

/** Places one star's label, shown wherever it has to be: on the first side where it covers the least of the obstacles,
 * inside the bounds if any side is. */
function placeOne(it: LabelItem, { z, gap = 0, obstacles = [], bounds = null }: LabelOptions): PlacedLabel {
  const all = SIDES.map(side => {
    const box = sideBox(it, side, z, gap)
    return { side, box, covers: obstacles.reduce((sum, o) => sum + shared(box, o), 0) }
  })
  const open = all.filter(p => !bounds || within(p.box, bounds))
  const { side, box } = (open.length ? open : all).reduce((best, p) => (p.covers < best.covers ? p : best))
  return { side, box }
}

// ---------- a map's labels and constellation names ----------

/** How far a label keeps from a star's centre, in the plane: just outside its mark, as the mockups place them. */
export const LABEL_R: Record<Stage, number> = { new: 36, shining: 26, cooling: 22, giant: 38, dying: 60, nova: 88, remnant: 46 }

/** The bright middle of each mark, in the plane: other stars' labels keep off it, and a tap there picks the star. */
export const CORE_R: Record<Stage, number> = { new: 16, shining: 10, cooling: 9, giant: 26, dying: 32, nova: 28, remnant: 24 }

/** How each mark holds its size as the sky is zoomed out, so a wide sky is stars and not only the lines between them:
 * below the zoom `from` it shrinks no further on screen, until it is `most` times its size in the plane, where it would
 * near its neighbours (stars are at least 130 apart). `label` and `core` are LABEL_R and CORE_R for it then, in pixels.
 * skymap.css draws it so (.sm-mark). */
export const HOLD: Record<Stage, { from: number; most: number; label: number; core: number }> = {
  new: { from: 0.85, most: 4.4, label: 10, core: 9 },
  shining: { from: 0.5, most: 2, label: 12, core: 11 },
  cooling: { from: 0.65, most: 2.8, label: 11, core: 10 },
  giant: { from: 0.42, most: 2, label: 12, core: 11 },
  dying: { from: 0.38, most: 1.8, label: 23, core: 12 },
  nova: { from: 0.36, most: 1.6, label: 32, core: 11 },
  remnant: { from: 0.28, most: 1.2, label: 13, core: 8 },
}

/** The radius in pixels of the ring round a picked star; skymap.css draws it the same (.sm-sel). */
export const ringPx = (stage: Stage, z: number) => Math.max(30, LABEL_R[stage] * z + 10)

/** A flat four-point sparkle round 0,0, as an SVG path (look A): points `r` from the middle, its sides curving in to
 * `r * k` on the diagonals. A lit star is one, on a map, in a list and in the heal moment. */
export function sparkle(r: number, k: number): string {
  const a = Math.round(r * k * 1000) / 1000
  return `M0 ${-r}Q${a} ${-a} ${r} 0Q${a} ${a} 0 ${r}Q${-a} ${a} ${-r} 0Q${-a} ${-a} 0 ${-r}Z`
}

/** Type sizes in pixels: a star's name and countdown, a constellation's code and name, and the widths they may take. */
export type LabelType = {
  name: number; nameLine: number; sub: number; subLine: number; maxW: number
  code: number; codeLine: number; full: number; fullLine: number; tagW: number
}
/** A text's width in pixels at a weight and size. */
export type Measure = (text: string, weight: number, size: number) => number
/** Which stars a map names: every one there is room for, the dying ones and supernovas, the focused constellation's, only
 * the one pointed at, or none, and no constellation either. The picked star is always named. */
export type LabelMode = 'all' | 'urgent' | 'focus' | 'pointed' | 'none'
/** How constellations are named on a map: code and name, the code alone, or not at all (the page names it itself). */
export type TagMode = 'full' | 'code' | 'none'

/** The label type grown for a map whose few labels should read larger (Tonight's window, as stars-home draws it): a
 * star's name and its line height by `scale`, the line under it and the constellations' names by half as much. */
export function scaleLabels(type: LabelType, scale: number): LabelType {
  const half = 1 + (scale - 1) / 2
  return {
    name: type.name * scale, nameLine: type.nameLine * scale, maxW: type.maxW * scale,
    sub: type.sub * half, subLine: type.subLine * half,
    code: type.code * half, codeLine: type.codeLine * half, full: type.full * half, fullLine: type.fullLine * half, tagW: type.tagW * half,
  }
}
/** A star's label: its side, its box in the plane, its width in pixels, how many lines its name takes, its countdown. */
export type StarLabel = { side: LabelSide; box: Box; w: number; lines: number; sub: string }
/** A constellation's name: its bottom left in the plane, its width in pixels, and the colour it is written in. */
export type SkyName = { id: number; x: number; y: number; w: number; code: string; name: string; colour: string }

const NAME_MIN_W = 40
/** The backing round the name of a star pointed at, in pixels on each side; skymap.css draws it (.sm-tip). */
const TIP_PAD = 8

/** How wide a name is on two lines, broken at the space that leaves the longer line shortest. */
function twoLineWidth(name: string, width: (text: string) => number): number {
  const words = name.split(' ')
  let least = Infinity
  for (let i = 1; i < words.length; i++) least = Math.min(least, Math.max(width(words.slice(0, i).join(' ')), width(words.slice(i).join(' '))))
  return least
}

type LabelStar = { id: number; subjectId: number; name: string; x: number; y: number; star: StarState }
type LabelSubject = { id: number; code: string; name: string; colour: string; sky: { cx: number; cy: number; r: number } | null }

/** What a map writes for a camera: each constellation's name just above and left of its stars (its region while it has
 * none), cut short to the room on screen rather than left out, and never two overlapping; then the stars' labels (the
 * mode says which, the picked star's always), clear of the names, of every star's bright middle, of
 * the ring round the picked star and of the `avoid` boxes (screen pixels, such as a zoom control), inside the open sky
 * (the screen less the inset). With a focus, only that constellation is named. `tags`: 'code' names each by its code
 * alone, whole or not at all; 'none' names none. */
export function skyLabels(input: {
  stars: readonly LabelStar[]
  subjects: readonly LabelSubject[]
  focus: number | null
  selected: number | null
  mode: LabelMode
  cam: Camera
  view: Size
  inset?: Inset
  type: LabelType
  measure: Measure
  now: number
  avoid?: readonly Box[]
  tags?: TagMode
  /** With 'pointed', the star under the mouse or the keyboard's focus. */
  pointed?: number | null
}): { labels: Map<number, StarLabel>; names: SkyName[] } {
  const { stars, subjects, focus, selected, mode, cam, view, inset = NO_INSET, type, measure, now, avoid = [], tags = 'full', pointed = null } = input
  const labels = new Map<number, StarLabel>()
  const names: SkyName[] = []
  if (mode === 'none') return { labels, names }
  const z = cam.z
  const shown = (subjectId: number) => focus == null || subjectId === focus
  const free = { left: inset.left, top: inset.top, right: view.w - inset.right, bottom: view.h - inset.bottom }
  const obstacles: Box[] = avoid.map(b => ({ x: (b.x - cam.tx) / z, y: (b.y - cam.ty) / z, w: b.w / z, h: b.h / z }))

  // Every star's bright middle, which names and labels keep clear of: a dimmed constellation's too, as it is still seen.
  const cores: Box[] = []
  for (const s of stars) {
    const stage = s.star.stage
    // The picked star's ring is kept clear as well.
    if (s.id === selected) {
      const c = ringPx(stage, z) / z
      cores.push({ x: s.x - c, y: s.y - c, w: 2 * c, h: 2 * c })
    } else {
      const c = Math.max(CORE_R[stage], HOLD[stage].core / z)
      cores.push({ x: s.x - c, y: s.y - c, w: 2 * c, h: 2 * c })
    }
  }

  const nameBoxes: Box[] = []
  for (const sub of subjects) {
    if (tags === 'none' || !shown(sub.id)) continue
    const name = tags === 'code' ? '' : sub.name
    const own = stars.filter(s => s.subjectId === sub.id)
    let left: number
    let top: number
    let right: number
    let bottom: number
    if (own.length) {
      // Past each mark, though not past the faint rings of a dying star and a supernova: they would push a name off a small map.
      const reach = (s: LabelStar) => Math.min(LABEL_R[s.star.stage], LABEL_R.remnant)
      left = Math.min(...own.map(s => s.x - reach(s)))
      top = Math.min(...own.map(s => s.y - reach(s)))
      right = Math.max(...own.map(s => s.x + reach(s)))
      bottom = Math.max(...own.map(s => s.y + reach(s)))
    } else if (sub.sky && sub.sky.r) {
      left = sub.sky.cx - sub.sky.r * 0.6
      top = sub.sky.cy - sub.sky.r * 0.6
      right = sub.sky.cx + sub.sky.r * 0.6
      bottom = sub.sky.cy + sub.sky.r * 0.6
    } else continue
    const h = type.codeLine + (name ? type.fullLine : 0)
    const codeW = measure(sub.code, 700, type.code)
    const natural = Math.ceil(Math.max(codeW, name ? measure(name, 500, type.full) : 0)) + 4
    // The least room it needs: a module code with its own name, or a code written alone (tags 'code'), whole; a name
    // that is all code may be cut short, down to a little.
    const least = name || tags === 'code' ? codeW : Math.min(NAME_MIN_W, natural)
    // Above and left of its stars; else above and right, below and left, below and right: the first clear of other
    // names, of every star's middle and of the avoid boxes, inside the open sky, with room to read it.
    const corners: [number, number, boolean][] = [[left, top - 6 / z, false], [right, top - 6 / z, true], [left, bottom + 6 / z + h / z, false], [right, bottom + 6 / z + h / z, true]]
    for (const [cornerX, y, alignRight] of corners) {
      const sy = cam.ty + y * z
      if (sy - h < free.top || sy > free.bottom) continue
      let x: number
      let w: number
      if (alignRight) {
        const ex = cam.tx + cornerX * z
        w = Math.min(type.tagW, natural, ex - free.left)
        if (ex > free.right || w < Math.min(natural, codeW)) continue
        x = cornerX - w / z
      } else {
        const sx = cam.tx + cornerX * z
        const room = free.right - sx - 4
        if (sx < free.left - 4 || room < least) continue
        w = Math.min(type.tagW, room, natural)
        x = cornerX
      }
      const box = { x, y: y - h / z, w: w / z, h: h / z }
      if (nameBoxes.some(o => hits(o, box)) || obstacles.some(o => hits(o, box)) || cores.some(o => hits(o, box))) continue
      nameBoxes.push(box)
      names.push({ id: sub.id, x, y, w, code: sub.code, name, colour: readableColour(sub.colour) })
      break
    }
  }
  obstacles.push(...nameBoxes.map(b => grow(b, 3 / z)), ...cores)

  const tip = mode === 'pointed'
  const items: (LabelItem & { lines: number; sub: string })[] = []
  for (const s of stars) {
    const stage = s.star.stage
    const named = s.id === selected || (tip ? s.id === pointed : shown(s.subjectId) && (mode === 'urgent' ? stage === 'dying' || stage === 'nova' : mode === 'all' || focus != null))
    if (!named) continue
    const sub = stage === 'dying' || stage === 'nova' ? countdownText(s.star, now, { short: true }) : ''
    const width = (text: string) => measure(text, 600, type.name)
    const whole = width(s.name)
    const lines = whole > type.maxW ? 2 : 1
    // A backing shows how wide the label is, so it is no wider than its two lines are.
    const nameW = tip && lines === 2 ? twoLineWidth(s.name, width) : whole
    const pad = tip ? 2 * TIP_PAD : 0
    const w = Math.ceil(Math.min(type.maxW, Math.max(nameW, sub ? measure(sub, 500, type.sub) : 0))) + 4 + pad
    const h = lines * type.nameLine + (sub ? type.subLine : 0) + pad
    // The picked star's label keeps outside its ring, even as the ring swells by 8%.
    const r = s.id === selected ? (ringPx(stage, z) + 6) / z : Math.max(LABEL_R[stage], HOLD[stage].label / z)
    const tie = stage === 'dying' || stage === 'giant' || stage === 'nova' ? soonest(s.star) : 0
    items.push({ id: s.id, x: s.x, y: s.y, r, w, h, stage, tie, lines, sub })
  }
  const bounds = { x: (free.left - cam.tx) / z, y: (free.top - cam.ty) / z, w: (free.right - free.left) / z, h: (free.bottom - free.top) / z }
  const room = { z, selected, gap: 4, space: 6, obstacles, bounds }
  const result = tip ? new Map(items.map(it => [it.id, placeOne(it, room)])) : placeLabels(items, room)
  for (const it of items) {
    const p = result.get(it.id)
    if (p) labels.set(it.id, { side: p.side, box: p.box, w: it.w, lines: it.lines, sub: it.sub })
  }
  return { labels, names }
}

// ---------- the camera ----------

/** The sky a map can be moved over: the plane an empty sky shows, widened to take in every point given (its stars,
 * and each subject's region), for the sky has no edge and grows as topics are added. */
export function skyBounds(points: readonly Point[]): Box {
  let minX = 0
  let minY = 0
  let maxX = PLANE.w
  let maxY = PLANE.h
  for (const p of points) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

const PLANE_BOX: Box = { x: 0, y: 0, w: PLANE.w, h: PLANE.h }

/** The camera that shows every point as large as it can, centred in the screen less the inset (where the page's own
 * panels sit) and a margin, no closer than maxZ and no further out than minZ (a sky too big to show whole at minZ
 * shows its middle, and the rest is a drag away). With no points it shows the whole plane. */
export function frame(points: readonly Point[], view: Size, inset: Inset = NO_INSET, opts: { margin?: number; maxZ?: number; minZ?: number } = {}): Camera {
  const pts = points.length ? points : [{ x: 0, y: 0 }, { x: PLANE.w, y: PLANE.h }]
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of pts) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  // An inset that leaves no room is ignored rather than framing into nothing.
  const pad = view.w - inset.left - inset.right > 0 && view.h - inset.top - inset.bottom > 0 ? inset : NO_INSET
  const freeW = Math.max(1, view.w - pad.left - pad.right)
  const freeH = Math.max(1, view.h - pad.top - pad.bottom)
  const m = Math.max(0, Math.min(opts.margin ?? 0, freeW / 4, freeH / 4))
  const zx = maxX > minX ? (freeW - 2 * m) / (maxX - minX) : Infinity
  const zy = maxY > minY ? (freeH - 2 * m) / (maxY - minY) : Infinity
  let z = Math.min(zx, zy, opts.maxZ ?? Infinity)
  if (opts.minZ != null) z = Math.max(z, Math.min(opts.minZ, opts.maxZ ?? Infinity))
  if (!Number.isFinite(z)) z = 1
  return { tx: pad.left + freeW / 2 - ((minX + maxX) / 2) * z, ty: pad.top + freeH / 2 - ((minY + maxY) / 2) * z, z }
}

/** The zoom the dotted lines are drawn for: the camera's own once it settles; while it moves (an ease, a pinch)
 * the one it had at rest, so nothing inside the moving world is drawn again each frame. The lines snap sharp at the end,
 * as the stars do. */
export const lineZoom = (atRest: number | null, z: number, moving: boolean) => (moving && atRest != null ? atRest : z)

/** The camera at zoom z, keeping the plane's point under the screen point `at` where it is. */
export function zoomAt(cam: Camera, z: number, at: Point): Camera {
  const x = (at.x - cam.tx) / cam.z
  const y = (at.y - cam.ty) / cam.z
  return { tx: at.x - x * z, ty: at.y - y * z, z }
}

/** The camera moved as little as needed for the middle of the screen (less the inset) to stay over the sky (`bounds`,
 * from skyBounds; the plane when not given). */
export function clampPan(cam: Camera, view: Size, inset: Inset = NO_INSET, bounds: Box = PLANE_BOX): Camera {
  const cx = inset.left + (view.w - inset.left - inset.right) / 2
  const cy = inset.top + (view.h - inset.top - inset.bottom) / 2
  const px = (cx - cam.tx) / cam.z
  const py = (cy - cam.ty) / cam.z
  const x = Math.min(bounds.x + bounds.w, Math.max(bounds.x, px))
  const y = Math.min(bounds.y + bounds.h, Math.max(bounds.y, py))
  return { tx: x === px ? cam.tx : cx - x * cam.z, ty: y === py ? cam.ty : cy - y * cam.z, z: cam.z }
}

/** A sky whose fit is at least this share of minZ is shown whole all the same. */
const NEARLY = 0.85

export type CameraMode = 'fit-all' | 'fit-focus' | 'fill' | 'fixed'

/** Where a map's camera goes. fixed: the plane, whatever the stars. fill: every point given, as large as they go.
 * fit-all: every star, whatever is in focus, so bringing a constellation forward dims the others where they are.
 * fit-focus: the focused stars, no closer than focusZoom times the whole sky's zoom, so the constellations round it stay
 * in view; without focus stars, every star. With minZ, fit-all and fit-focus come no further out than that (a sky that
 * nearly fits there is still shown whole), and a bigger sky shows part of itself, the rest a drag away: its `home` (the
 * constellation of the star to do next) when nothing is in focus, or a focus that would be off the screen. A part shown
 * is slid to have more of the sky in view beside it, unless the map can't be moved (`still`), where it sits in the
 * middle. */
export function cameraTarget(mode: CameraMode, all: readonly Point[], focus: readonly Point[], view: Size, inset?: Inset,
  opts: { margin?: number; maxZ?: number; minZ?: number; focusZoom?: number; home?: readonly Point[]; still?: boolean } = {}): Camera {
  if (mode === 'fixed') return frame([], view, inset)
  const fits = frame(all, view, inset, { margin: opts.margin, maxZ: opts.maxZ })
  const whole = opts.minZ != null && fits.z < opts.minZ * NEARLY ? frame(all, view, inset, { margin: opts.margin, maxZ: opts.maxZ, minZ: opts.minZ }) : fits
  const slid = (cam: Camera, pts: readonly Point[]) =>
    opts.still ? cam : keepInSky(cam, [...all, ...pts], view, inset ?? NO_INSET, opts.margin ?? 0)
  // Part of a sky too big to show whole: these points framed, as large as they fit but no closer than the whole sky's
  // zoom.
  const onto = (pts: readonly Point[]) => slid(frame(pts, view, inset, { margin: opts.margin, maxZ: whole.z }), pts)
  if (mode === 'fill') return whole
  if (!focus.length) return opts.home?.length && !inView(whole, all, view, inset ?? NO_INSET) ? onto(opts.home) : whole
  if (mode === 'fit-all') return inView(whole, focus, view, inset ?? NO_INSET) ? whole : onto(focus)
  const cap = opts.focusZoom ? opts.focusZoom * whole.z : Infinity
  const cam = frame(focus, view, inset, { margin: opts.margin, maxZ: Math.min(opts.maxZ ?? Infinity, cap) })
  // What is framed counts as sky too: an empty constellation's region can lie past every star.
  return slid(cam, focus)
}

/** Whether every point is on the screen (less the inset) under the camera. */
function inView(cam: Camera, points: readonly Point[], view: Size, inset: Inset): boolean {
  return points.every(p => {
    const x = p.x * cam.z + cam.tx
    const y = p.y * cam.z + cam.ty
    return x >= inset.left && x <= view.w - inset.right && y >= inset.top && y <= view.h - inset.bottom
  })
}

/** The camera slid, along each side, as little as needed for the screen (less the inset) to show the sky (these points
 * and the margin round them) rather than the empty space past it; where all of it fits that way, it sits in the middle.
 * Points the camera framed stay in view, as they lie within it. */
function keepInSky(cam: Camera, all: readonly Point[], view: Size, inset: Inset, margin: number): Camera {
  if (!all.length) return cam
  const m = margin / cam.z
  const fit = (lo: number, hi: number, start: number, end: number, t: number) => {
    // [lo, hi]: the sky along this side, in the plane; [start, end]: the open screen, in pixels; t: tx or ty.
    const from = (start - t) / cam.z
    const to = (end - t) / cam.z
    if (hi - lo < to - from) return (start + end) / 2 - ((lo + hi) / 2) * cam.z
    if (from < lo) return start - lo * cam.z
    if (to > hi) return end - hi * cam.z
    return t
  }
  const xs = all.map(p => p.x)
  const ys = all.map(p => p.y)
  return {
    tx: fit(Math.min(...xs) - m, Math.max(...xs) + m, inset.left, view.w - inset.right, cam.tx),
    ty: fit(Math.min(...ys) - m, Math.max(...ys) + m, inset.top, view.h - inset.bottom, cam.ty),
    z: cam.z,
  }
}

/** The order the map's stars are read in: the constellation in front alone, top to bottom and left to right; with
 * none in front, constellation by constellation (in `subjects` order), each top to bottom. Tab lands on the first. */
export function readingOrder<T extends { id: number; subjectId: number; x: number; y: number }>(stars: readonly T[], subjects: readonly number[], focus: number | null): T[] {
  const rank = new Map(subjects.map((id, i) => [id, i]))
  const last = subjects.length
  const pool = focus == null ? stars : stars.filter(s => s.subjectId === focus)
  return [...pool].sort((a, b) => (rank.get(a.subjectId) ?? last) - (rank.get(b.subjectId) ?? last) || a.y - b.y || a.x - b.x)
}

export type Direction = 'up' | 'down' | 'left' | 'right'
const AHEAD: Record<Direction, Point> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } }

/** The star an arrow key moves to from star `from`: the nearest that way, counting distance along the arrow plus twice
 * the distance across it, from those within 45 degrees of the arrow if there are any, else from all that way. null when
 * there is none that way. Arrows can't promise to reach every star of every sky: mapKeyTarget adds a way that does. */
export function nearestInDirection(stars: readonly { id: number; x: number; y: number }[], from: number, dir: Direction): number | null {
  const start = stars.find(s => s.id === from)
  if (!start) return null
  const d = AHEAD[dir]
  let cone: { id: number; score: number } | null = null
  let wide: { id: number; score: number } | null = null
  for (const s of stars) {
    const vx = s.x - start.x
    const vy = s.y - start.y
    const along = vx * d.x + vy * d.y
    if (s.id === from || along <= 0) continue
    const across = Math.abs(vx * d.y - vy * d.x)
    const score = along + 2 * across
    if (across <= along && (!cone || score < cone.score)) cone = { id: s.id, score }
    if (!wide || score < wide.score) wide = { id: s.id, score }
  }
  return (cone ?? wide)?.id ?? null
}

const KEY_DIRECTION = new Map<string, Direction>([['ArrowUp', 'up'], ['ArrowDown', 'down'], ['ArrowLeft', 'left'], ['ArrowRight', 'right']])

/** Where a key moves the map's focus from star `from`, `order` being the stars it can reach in reading order: an arrow
 * to the nearest star that way; Page Down and Page Up to the next and previous in the order, and Home and End to its
 * first and last, which between them reach every star. null for one of these keys with nowhere to go; undefined for any
 * other key, which isn't the map's. */
export function mapKeyTarget(order: readonly { id: number; x: number; y: number }[], from: number, key: string): number | null | undefined {
  const dir = KEY_DIRECTION.get(key)
  if (dir) return nearestInDirection(order, from, dir)
  const i = order.findIndex(s => s.id === from)
  if (key === 'Home') return order.length ? order[0].id : null
  if (key === 'End') return order.length ? order[order.length - 1].id : null
  if (key === 'PageDown') return i >= 0 && i < order.length - 1 ? order[i + 1].id : null
  if (key === 'PageUp') return i > 0 ? order[i - 1].id : null
  return undefined
}

// ---------- words ----------

const STAGE_NAME: Record<Stage, string> = {
  new: 'Not lit yet', shining: 'Shining', cooling: 'Cooling', giant: 'Red giant', dying: 'Dying', nova: 'Supernova', remnant: 'Remnant',
}
const VERB: Record<Stage, string> = {
  new: 'Light', shining: 'Test', cooling: 'Heal', giant: 'Heal', dying: 'Heal', nova: 'Reignite', remnant: 'Reignite',
}

/** A star's life in order, from not lit to remnant: the order the key and the front page's numbers list the stages. */
export const LIFE_ORDER: Stage[] = ['new', 'shining', 'cooling', 'giant', 'dying', 'nova', 'remnant']

// What each stage means in plain words, and what to do about it (the names alone said nothing).
// True to the star model (server/stars.mjs): not lit has no full round yet; a star shines while its life is at least
// three quarters, cools to a half, swells to a red giant to a quarter and dies below it; at none it goes supernova,
// and two days later it is a remnant, fading. Testing it in a full round lights, heals or reignites it.
const MEANS: Record<Stage, string> = {
  new: 'Never tested', shining: 'Remembered', cooling: 'Starting to fade', giant: 'Fading fast', dying: 'Nearly forgotten',
  nova: 'Forgotten', remnant: 'Forgotten a while ago',
}
const TO_DO: Record<Stage, string> = {
  new: 'Test it to light it', shining: 'Nothing to do yet', cooling: 'Test it soon', giant: 'Test it to heal it', dying: 'Test it now',
  nova: 'Test it to reignite it', remnant: 'Test it to reignite it',
}

/** What a stage means: "Never tested", "Remembered", "Starting to fade". */
export const stageMeans = (stage: Stage) => MEANS[stage]
/** What to do about a star in that stage: "Test it soon", "Nothing to do yet". */
export const stageToDo = (stage: Stage) => TO_DO[stage]

/** What the sky is, as the pages say it where there is room. */
export const SKY_INTRO = 'Every topic is a star. Test it and it shines. Leave it and it cools, swells and goes supernova.'

export const stageLabel = (stage: Stage) => STAGE_NAME[stage]

/** "1 star needs you", "7 stars need you". */
export const needYouText = (n: number) => (n === 1 ? '1 star needs you' : `${n} stars need you`)

/** What a star's button says: "Heal it", or with a name, "Heal Bellman-Ford". */
export const verbFor = (stage: Stage, name?: string) => `${VERB[stage]} ${name ?? 'it'}`

/** A stretch of time ahead, roughly: "about a day", "about 4 days", "about 3 weeks", "about 2 months". */
export function aboutDays(days: number): string {
  if (days < 1) return 'less than a day'
  if (days < 1.5) return 'about a day'
  if (days < 13.5) return `about ${Math.round(days)} days`
  if (days < 52.5) return `about ${Math.round(days / 7)} weeks`
  return `about ${Math.round(days / 30)} months`
}

const dayStart = (at: number) => {
  const d = new Date(at)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** How long ago, by the calendar in local time: "today", "yesterday", "9 days ago", "3 weeks ago", "2 months ago". */
export function agoText(at: number, now: number): string {
  const d = Math.round((dayStart(now) - dayStart(at)) / DAY)
  if (d <= 0) return 'today'
  if (d === 1) return 'yesterday'
  if (d < 21) return `${d} days ago`
  if (d < 56) return `${Math.round(d / 7)} weeks ago`
  return `${Math.round(d / 30)} months ago`
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Time a bright star has left, as the mockup says it: "about 3 more weeks", "about one more day". */
function aboutMore(days: number): string {
  if (days < 1) return 'less than a day'
  if (days < 1.5) return 'about one more day'
  if (days < 13.5) return `about ${Math.round(days)} more days`
  if (days < 52.5) return `about ${Math.round(days / 7)} more weeks`
  return `about ${Math.round(days / 30)} more months`
}

function inDays(n: number, short: boolean) {
  if (n <= 0) return 'today'
  if (n === 1) return 'tomorrow'
  return short && n < 13.5 ? `in ${n} days` : `in ${aboutDays(n)}`
}

/** A star's countdown. As the card says it, the mockup's lines: "Goes supernova in about 2 days", "Bright for about 3
 * more weeks". short, as a label or a screen reader says it: "goes supernova in 2 days", nothing for one not lit yet. */
export function countdownText(star: StarState, now: number, opts: { short?: boolean } = {}): string {
  const short = opts.short === true
  const say = (text: string) => (short ? text : cap(text))
  switch (star.stage) {
    case 'new':
      return short ? '' : 'Not lit yet. Test it once to light it.'
    case 'shining':
      return say(`bright for ${aboutMore(star.brightFor ?? 0)}`)
    case 'cooling':
      return short ? `bright for ${aboutMore(star.brightFor ?? 0)}` : `Starting to cool. Bright for ${aboutMore(star.brightFor ?? 0)}`
    case 'giant':
      return short ? `goes supernova ${inDays(star.daysLeft ?? 0, true)}` : `Swelling. Goes supernova ${inDays(star.daysLeft ?? 0, false)}`
    case 'dying':
      return say(`goes supernova ${inDays(star.daysLeft ?? 0, short)}`)
    case 'nova':
      return say(`went supernova ${agoText(star.novaAt ?? now, now)}`)
    case 'remnant':
      return short ? `went supernova ${agoText(star.novaAt ?? now, now)}` : `Went supernova ${agoText(star.novaAt ?? now, now)}. Fading.`
  }
}

/** A subject's next exam (its day, YYYY-MM-DD, as the server gives it) in words: "Exam today", "Exam tomorrow",
 * "Exam in 30 days, Thursday 14 January". */
export function examText(date: string | null, now: number): string {
  const m = date ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) : null
  if (!m) return 'No exam in Tidal yet'
  const day = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const d = Math.round((day.getTime() - dayStart(now)) / DAY)
  if (d <= 0) return 'Exam today'
  if (d === 1) return 'Exam tomorrow'
  return `Exam in ${d} days, ${day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}`
}

/** "28 topics in 3 constellations", as the mockup counts the sky. */
export function skyCountText(topics: number, constellations: number): string {
  if (!topics) return 'No topics yet'
  const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`
  return `${many(topics, 'topic', 'topics')} in ${many(constellations, 'constellation', 'constellations')}`
}

/** A star button's name for a screen reader: "Bellman-Ford, dying, goes supernova in 2 days". */
export function starAriaLabel(name: string, star: StarState, now: number): string {
  return [name, stageLabel(star.stage).toLowerCase(), countdownText(star, now, { short: true })].filter(Boolean).join(', ')
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)

/** What a screen reader hears when the map's view changes: the picked star (its stage, said once, and its countdown),
 * the constellation in front with its counts, or the whole sky. Each sentence ends with one full stop. */
export function viewAnnouncement(picked: { name: string; star: StarState } | null, subject: { id: number; code: string; name: string } | null,
  stars: readonly { subjectId: number; star: StarState }[], now: number): string {
  if (picked) {
    const stage = stageLabel(picked.star.stage)
    const said = sentence(countdownText(picked.star, now))
    const named = said.toLowerCase().includes(stage.toLowerCase()) // "Went supernova 2 days ago" names its stage already
    return named ? `${picked.name}: ${said.charAt(0).toLowerCase()}${said.slice(1)}` : `${picked.name}: ${stage.toLowerCase()}. ${said}`
  }
  if (subject) {
    const counts = countsText(skyCounts(stars.filter(s => s.subjectId === subject.id)))
    return `Showing ${subject.name ? `${subject.code} ${subject.name}` : subject.code}. ${sentence(counts || 'No stars here yet')}`
  }
  return 'Showing all constellations.'
}

// ---------- a constellation's health ----------

export type SkyCounts = { bright: number; trouble: number; lost: number; notLit: number; total: number; byStage: Record<Stage, number> }

/** Shining and cooling stars are bright, red giants and dying ones in trouble, supernovas and remnants lost. */
export function skyCounts(stars: readonly { star: { stage: Stage } }[]): SkyCounts {
  const byStage: Record<Stage, number> = { new: 0, shining: 0, cooling: 0, giant: 0, dying: 0, nova: 0, remnant: 0 }
  for (const s of stars) byStage[s.star.stage] += 1
  return {
    bright: byStage.shining + byStage.cooling, trouble: byStage.giant + byStage.dying, lost: byStage.nova + byStage.remnant,
    notLit: byStage.new, total: stars.length, byStage,
  }
}

/** "6 bright, 2 in trouble, 1 lost, 3 not lit", leaving out what there is none of. */
export function countsText(c: SkyCounts): string {
  const parts: [number, string][] = [[c.bright, 'bright'], [c.trouble, 'in trouble'], [c.lost, 'lost'], [c.notLit, 'not lit']]
  return parts.filter(([n]) => n > 0).map(([n, words]) => `${n} ${words}`).join(', ')
}

const URGENT: Partial<Record<Stage, number>> = { dying: 0, nova: 1, giant: 2 }
const soonest = (s: StarState) => (s.stage === 'nova' ? -(s.novaAt ?? 0) : s.life * (s.lifeDays ?? 0))

/** The stars that need attention, most urgent first: dying (soonest gone first), supernovas (newest first), red giants
 * (soonest gone first). The server's mostUrgent in stars.mjs, for the page. */
export function needYou<T extends { star: StarState }>(stars: readonly T[]): T[] {
  return stars
    .filter(s => URGENT[s.star.stage] !== undefined)
    .sort((a, b) => (URGENT[a.star.stage] ?? 0) - (URGENT[b.star.stage] ?? 0) || soonest(a.star) - soonest(b.star))
}

/** The star to do next: the one that needs attention most; else a lost one (the newest supernova); else the first not lit;
 * else the bright one that fades first. */
export function nextStar<T extends { id: number; star: StarState }>(stars: readonly T[]): T | null {
  const urgent = needYou(stars)[0]
  if (urgent) return urgent
  const of = (stage: Stage) => stars.filter(s => s.star.stage === stage)
  const lost = of('remnant').sort((a, b) => (b.star.novaAt ?? 0) - (a.star.novaAt ?? 0))[0]
  if (lost) return lost
  const unlit = of('new').sort((a, b) => a.id - b.id)[0]
  if (unlit) return unlit
  return [...of('cooling'), ...of('shining')].sort((a, b) => a.star.life - b.star.life)[0] ?? null
}

/** How near an exam is, in days, when its subject's stars come first. */
const EXAM_SOON = 14
const isBright = (s: { star: StarState }) => s.star.stage === 'shining' || s.star.stage === 'cooling'

/** What to do next, and the exam that puts it first if one does. In the two weeks before an exam, by the calendar, its
 * subject's stars come first until they are all bright: the nearest exam's, then the next one's. After that it is the star
 * to do next in the whole sky, though testing bright stars again starts with the exams' own. The server's nextToDo in
 * stats.mjs, for the page. */
export function nextUp<T extends { id: number; subjectId: number; star: StarState }>(
  stars: readonly T[], subjects: readonly { id: number; code: string; examAt: number | null }[], now: number,
): { star: T; exam: ExamSoon | null } | null {
  const exams = subjects
    .flatMap(({ id, code, examAt }) => (examAt == null ? [] : [{ id, code, examAt, days: Math.max(0, Math.round((dayStart(examAt) - dayStart(now)) / DAY)) }]))
    .filter(e => e.days <= EXAM_SOON)
    .sort((a, b) => a.examAt - b.examAt)
  const forExam = (from: readonly T[]) => {
    for (const { id, code, days } of exams) {
      const star = nextStar(from.filter(s => s.subjectId === id))
      if (star) return { star, exam: { code, days } }
    }
    return null
  }
  const star = nextStar(stars)
  if (!star) return null
  return forExam(stars.filter(s => !isBright(s))) ?? (isBright(star) ? forExam(stars) : null) ?? { star, exam: null }
}

/** Why a star comes first: "CSC2032 exam in 12 days", "CSC2032 exam tomorrow", "CSC2032 exam today". */
export function examSoonText({ code, days }: ExamSoon): string {
  if (days <= 0) return `${code} exam today`
  return days === 1 ? `${code} exam tomorrow` : `${code} exam in ${days} days`
}

// ---------- colours ----------

const NIGHT = [11, 16, 48] // the night sky, #0b1030 (look A)
const DIM_TEXT = '#a3a8cf'
const linear = (c: number) => {
  const v = c / 255
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
const luminance = ([r, g, b]: number[]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
const NIGHT_LUMINANCE = luminance(NIGHT)
const toHex = (rgb: number[]) => '#' + rgb.map(c => c.toString(16).padStart(2, '0')).join('')

/** A subject's colour for text on the night sky: Tidal's colour when it reads well enough there (4.5 to 1), else mixed
 * with white just far enough that it does. Marks, lines and glows keep Tidal's colour as it is. */
export function readableColour(colour: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(colour)) return DIM_TEXT
  const rgb = [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16))
  for (let step = 0; step <= 50; step++) {
    const mixed = step === 0 ? rgb : rgb.map(c => Math.round(c + ((255 - c) * step) / 50))
    if ((luminance(mixed) + 0.05) / (NIGHT_LUMINANCE + 0.05) >= 4.5) return step === 0 ? colour.toLowerCase() : toHex(mixed)
  }
  return '#ffffff'
}
