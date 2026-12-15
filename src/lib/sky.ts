// The sky's pure helpers: where a constellation's lines run, where labels go so none collide, how the camera frames
// stars on a screen, and the words a star is described with. No DOM here, and only syntax TypeScript can simply erase:
// test/sky.test.mjs runs this file in Node with type stripping.
import type { Stage, StarState } from './types'

const DAY = 86_400_000

/** The sky's plane: every subject's region and every star's place are in it. */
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

export type LabelSide = 'below' | 'above' | 'right' | 'left'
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
  /** Boxes in the plane labels keep clear of: constellation names, and stars' bright middles. A box with a stage (a
   * star's) is kept clear only by labels of stars as urgent or less, so a dying star's label may cover a shining one. */
  obstacles?: readonly (Box & { stage?: Stage })[]
  /** The box every label stays inside, in the plane. */
  bounds?: Box | null
}

const SIDES: LabelSide[] = ['below', 'above', 'right', 'left']
const LABEL_RANK: Partial<Record<Stage, number>> = { dying: 0, nova: 1, giant: 2 }
const stageRank = (stage: Stage) => LABEL_RANK[stage] ?? 3

const hits = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const within = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h
const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + 2 * by, h: b.h + 2 * by })

function sideBox(it: LabelItem, side: LabelSide, z: number, gap: number): Box {
  const w = it.w / z
  const h = it.h / z
  const g = gap / z
  if (side === 'below') return { x: it.x - w / 2, y: it.y + it.r + g, w, h }
  if (side === 'above') return { x: it.x - w / 2, y: it.y - it.r - g - h, w, h }
  if (side === 'right') return { x: it.x + it.r + g, y: it.y - h / 2, w, h }
  return { x: it.x - it.r - g - w, y: it.y - h / 2, w, h }
}

/** Places star labels so that none overlap: the selected star first, then dying stars, supernovas, red giants and the
 * rest (the list's order within each). Each tries below its star, then above, right and left, and takes the first side
 * clear of the labels placed so far, the obstacles and the bounds; a label that fits nowhere is left out, and shows
 * once zoomed in far enough. The selected star's label always shows. Returns the shown labels by star id. */
export function placeLabels(items: readonly LabelItem[], opts: LabelOptions): Map<number, PlacedLabel> {
  const { z, selected = null, gap = 0, space = 0, obstacles = [], bounds = null } = opts
  const rank = (it: LabelItem) => (it.id === selected ? -1 : stageRank(it.stage))
  const order = [...items].sort((a, b) => rank(a) - rank(b) || (a.tie ?? 0) - (b.tie ?? 0))
  const apart = space / z / 2
  const placed = new Map<number, PlacedLabel>()
  const taken: Box[] = []
  for (const it of order) {
    const mine = rank(it)
    const kept = obstacles.filter(o => o.stage === undefined || stageRank(o.stage) <= mine)
    let pick: PlacedLabel | null = null
    for (const side of SIDES) {
      const box = sideBox(it, side, z, gap)
      const room = grow(box, apart)
      if (taken.some(t => hits(t, room)) || kept.some(o => hits(o, box)) || (bounds && !within(box, bounds))) continue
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

// ---------- the camera ----------

/** The camera that shows every point as large as it can, centred in the screen less the inset (where the page's own
 * panels sit) and a margin, and no closer than maxZ. With no points it shows the whole plane. */
export function frame(points: readonly Point[], view: Size, inset: Inset = NO_INSET, opts: { margin?: number; maxZ?: number } = {}): Camera {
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
  if (!Number.isFinite(z)) z = 1
  return { tx: pad.left + freeW / 2 - ((minX + maxX) / 2) * z, ty: pad.top + freeH / 2 - ((minY + maxY) / 2) * z, z }
}

/** The camera at zoom z, keeping the plane's point under the screen point `at` where it is. */
export function zoomAt(cam: Camera, z: number, at: Point): Camera {
  const x = (at.x - cam.tx) / cam.z
  const y = (at.y - cam.ty) / cam.z
  return { tx: at.x - x * z, ty: at.y - y * z, z }
}

/** The camera moved as little as needed for the middle of the screen (less the inset) to stay over the plane. */
export function clampPan(cam: Camera, view: Size, inset: Inset = NO_INSET): Camera {
  const cx = inset.left + (view.w - inset.left - inset.right) / 2
  const cy = inset.top + (view.h - inset.top - inset.bottom) / 2
  const px = (cx - cam.tx) / cam.z
  const py = (cy - cam.ty) / cam.z
  const x = Math.min(PLANE.w, Math.max(0, px))
  const y = Math.min(PLANE.h, Math.max(0, py))
  return { tx: x === px ? cam.tx : cx - x * cam.z, ty: y === py ? cam.ty : cy - y * cam.z, z: cam.z }
}

// ---------- words ----------

const STAGE_NAME: Record<Stage, string> = {
  new: 'Not lit yet', shining: 'Shining', cooling: 'Cooling', giant: 'Red giant', dying: 'Dying', nova: 'Supernova', remnant: 'Remnant',
}
const VERB: Record<Stage, string> = {
  new: 'Light', shining: 'Test', cooling: 'Heal', giant: 'Heal', dying: 'Heal', nova: 'Reignite', remnant: 'Reignite',
}

export const stageLabel = (stage: Stage) => STAGE_NAME[stage]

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

function inDays(n: number, short: boolean) {
  if (n <= 0) return 'today'
  if (n === 1) return 'tomorrow'
  return short && n < 13.5 ? `in ${n} days` : `in ${aboutDays(n)}`
}

/** A star's countdown. As the card says it: "Goes supernova in about 2 days", "Bright for about 3 weeks". short, as a
 * label or a screen reader says it: "goes supernova in 2 days", and nothing for a star not lit yet. */
export function countdownText(star: StarState, now: number, opts: { short?: boolean } = {}): string {
  const short = opts.short === true
  const say = (text: string) => (short ? text : cap(text))
  switch (star.stage) {
    case 'new':
      return short ? '' : 'Test it once to light it'
    case 'shining':
    case 'cooling':
      return say(`bright for ${aboutDays(star.brightFor ?? 0)}`)
    case 'giant':
      return short ? `goes supernova ${inDays(star.daysLeft ?? 0, true)}` : `Swelling. Goes supernova ${inDays(star.daysLeft ?? 0, false)}`
    case 'dying':
      return say(`goes supernova ${inDays(star.daysLeft ?? 0, short)}`)
    case 'nova':
      return say(`went supernova ${agoText(star.novaAt ?? now, now)}`)
    case 'remnant':
      return short ? `exploded ${agoText(star.novaAt ?? now, now)}` : `Exploded ${agoText(star.novaAt ?? now, now)}. Reignite it any time.`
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

/** "28 stars in 3 constellations". */
export function skyCountText(stars: number, constellations: number): string {
  if (!stars) return 'No stars yet'
  const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`
  return `${many(stars, 'star', 'stars')} in ${many(constellations, 'constellation', 'constellations')}`
}

/** A star button's name for a screen reader: "Bellman-Ford, dying, goes supernova in 2 days". */
export function starAriaLabel(name: string, star: StarState, now: number): string {
  return [name, stageLabel(star.stage).toLowerCase(), countdownText(star, now, { short: true })].filter(Boolean).join(', ')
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

/** The stars that need him, most urgent first: dying (soonest gone first), supernovas (newest first), red giants
 * (soonest gone first). The server's mostUrgent in stars.mjs, for the page. */
export function needYou<T extends { star: StarState }>(stars: readonly T[]): T[] {
  return stars
    .filter(s => URGENT[s.star.stage] !== undefined)
    .sort((a, b) => (URGENT[a.star.stage] ?? 0) - (URGENT[b.star.stage] ?? 0) || soonest(a.star) - soonest(b.star))
}

/** The star to do next: the one that needs him most; else a lost one (the newest supernova); else the bright one that
 * fades first; else the first not lit. */
export function nextStar<T extends { id: number; star: StarState }>(stars: readonly T[]): T | null {
  const urgent = needYou(stars)[0]
  if (urgent) return urgent
  const of = (stage: Stage) => stars.filter(s => s.star.stage === stage)
  const lost = of('remnant').sort((a, b) => (b.star.novaAt ?? 0) - (a.star.novaAt ?? 0))[0]
  if (lost) return lost
  const fading = [...of('cooling'), ...of('shining')].sort((a, b) => a.star.life - b.star.life)[0]
  if (fading) return fading
  return of('new').sort((a, b) => a.id - b.id)[0] ?? null
}

// ---------- colours ----------

const NIGHT = [5, 6, 26] // the night sky, #05061a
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
