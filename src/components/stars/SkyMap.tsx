import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent } from 'react'
import type { SkyStar, Stage, Subject } from '../../lib/types'
import { PLANE, clampPan, constellationLines, countdownText, frame, placeLabels, readableColour, starAriaLabel, zoomAt } from '../../lib/sky'
import type { Box, Camera, Inset, LabelItem, Point } from '../../lib/sky'
import { useSize } from '../../lib/hooks'
import { CORE_R, LABEL_R, StarMark } from './Star'
import './skymap.css'

// The sky as a map: one SVG of the 1600 x 1000 plane (each constellation's lines and its stars) under a camera, and
// over it a layer of real buttons, one per star, carrying the labels, which keep their size at any zoom and never
// collide (placeLabels). The camera eases when the focus changes; on a page that lets it move, it also pans by drag,
// zooms by wheel, pinch or its buttons, and keeps the picked star clear of the page's own panels (`inset`).
//
// Used by the expanded sky, the home window, the phone's hero and the visitors' anonymous sky (no labels, no buttons).

export type SkyLabels = 'all' | 'urgent' | 'focus' | 'none'
export type SkyCamera = 'fit-all' | 'fit-focus' | 'fixed'

type Props = {
  stars: SkyStar[]
  subjects: Subject[]
  /** A subject to bring forward: the others' stars are shadowed out and their labels hide. */
  focus?: number | null
  selected?: number | null
  /** all: every star's label that fits (the focused constellation's only, when there is one); urgent: dying stars and
   * supernovas; focus: the focused constellation's; none. The selected star's label always shows. */
  labels?: SkyLabels
  /** fit-all frames every star; fit-focus the focused constellation's (every star without one); fixed shows the whole
   * plane and never moves. */
  camera?: SkyCamera
  /** Stars are buttons; the camera can move unless it is fixed. Without it the map is a picture. */
  interactive?: boolean
  onPick?: (id: number) => void
  /** A tap on the sky away from any star. */
  onBackground?: () => void
  /** Where the page's own panels cover the map, in pixels from each edge: stars are framed and kept clear of them. */
  inset?: Inset
  /** The map's name for a screen reader. */
  label?: string
  className?: string
}

const NO_INSET: Inset = { top: 0, right: 0, bottom: 0, left: 0 }
const FONT = '"Hanken Grotesk Variable", system-ui, sans-serif'
const DRAW_ORDER: Stage[] = ['remnant', 'new', 'nova', 'giant', 'dying', 'cooling', 'shining']
const UNKNOWN_COLOUR = '#a3a8cf'

// Label type on a wide map and a narrow one (a phone), in pixels. skymap.css sets the same from these.
type Type = { name: number; nameLine: number; sub: number; subLine: number; maxW: number; code: number; codeLine: number; full: number; fullLine: number; tagW: number }
const WIDE: Type = { name: 14, nameLine: 17, sub: 12, subLine: 15, maxW: 190, code: 15, codeLine: 19, full: 12.5, fullLine: 16, tagW: 260 }
const NARROW: Type = { name: 12.5, nameLine: 15, sub: 10.5, subLine: 13, maxW: 140, code: 13.5, codeLine: 17, full: 11, fullLine: 14, tagW: 200 }

// Text widths from a canvas in the labels' own font, kept until the font changes.
const widths = new Map<string, number>()
let pen: CanvasRenderingContext2D | null | undefined
function measure(text: string, weight: number, size: number): number {
  const font = `${weight} ${size}px ${FONT}`
  const key = `${font}|${text}`
  let w = widths.get(key)
  if (w === undefined) {
    if (pen === undefined) pen = document.createElement('canvas').getContext('2d')
    if (pen) {
      pen.font = font
      w = pen.measureText(text).width
    } else w = text.length * size * 0.56
    widths.set(key, w)
  }
  return w
}

/** Bumps once the labels' font has loaded, so they are measured again in it. */
function useFontLoaded(type: Type): number {
  const [loaded, setLoaded] = useState(0)
  useEffect(() => {
    if (!('fonts' in document)) return
    let live = true
    Promise.all([500, 600, 700].map(weight => document.fonts.load(`${weight} ${type.name}px ${FONT}`)))
      .catch(() => undefined)
      .then(() => {
        if (!live) return
        widths.clear()
        setLoaded(n => n + 1)
      })
    return () => { live = false }
  }, [type])
  return loaded
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
/** The radius in pixels of the ring round the picked star; skymap.css draws it the same (.sm-sel). */
const ringPx = (stage: Stage, z: number) => Math.max(30, LABEL_R[stage] * z + 10)
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const urgency = (s: SkyStar) => (s.star.stage === 'nova' ? -(s.star.novaAt ?? 0) : s.star.life * (s.star.lifeDays ?? 0))
type Motion = 'live' | 'ease' | 'quick'
type Gesture = { pts: Map<number, Point>; start: Camera; a: Point; b: Point | null; moved: boolean }

export function SkyMap({
  stars, subjects, focus = null, selected = null, labels = 'all', camera = 'fit-focus', interactive = true,
  onPick, onBackground, inset: insetProp = NO_INSET, label = 'Your sky', className,
}: Props) {
  // The same inset as a new object each render would place the labels again each render: keep it while it is equal.
  const insetKey = `${insetProp.top} ${insetProp.right} ${insetProp.bottom} ${insetProp.left}`
  const inset = useMemo(() => insetProp, [insetKey])
  const rootRef = useRef<HTMLDivElement>(null)
  const size = useSize(rootRef)
  const uid = useId().replace(/[^\w-]/g, '')
  const movable = interactive && camera !== 'fixed'
  const type = size && size.w < 600 ? NARROW : WIDE
  const fontLoaded = useFontLoaded(type)
  const now = useMemo(() => Date.now(), [stars])

  const subjectById = useMemo(() => new Map(subjects.map(s => [s.id, s])), [subjects])
  const focusId = focus != null && subjectById.has(focus) ? focus : null
  const picked = stars.find(s => s.id === selected) ?? null
  const colourOf = (subjectId: number) => subjectById.get(subjectId)?.colour ?? UNKNOWN_COLOUR

  // ---------- the camera ----------

  const [cam, setCam] = useState<Camera | null>(null)
  const [settled, setSettled] = useState<Camera | null>(null) // what the labels are placed for
  const [motion, setMotion] = useState<Motion>('live')
  const camRef = useRef(cam)
  const sizeRef = useRef(size)
  const insetRef = useRef(inset)
  sizeRef.current = size
  insetRef.current = inset

  const limits = useMemo(() => {
    if (!size) return { min: 0.05, max: 2 }
    const whole = frame([], size, inset).z
    return { min: whole * 0.85, max: Math.max(1.6, whole * 3) }
  }, [size, inset])
  const limitsRef = useRef(limits)
  limitsRef.current = limits

  const move = (next: Camera, how: Motion, settle = true) => {
    camRef.current = next
    setMotion(how)
    setCam(next)
    if (settle) setSettled(next)
  }

  // What the camera frames: the focused constellation's stars (its region while it has none), or every star.
  const fitPoints = useMemo<Point[]>(() => {
    if (camera === 'fixed') return []
    if (camera === 'fit-focus' && focusId != null) {
      const own = stars.filter(s => s.subjectId === focusId)
      if (own.length) return own
      const sky = subjectById.get(focusId)?.sky
      if (sky && sky.r) return [{ x: sky.cx - sky.r * 0.6, y: sky.cy - sky.r * 0.6 }, { x: sky.cx + sky.r * 0.6, y: sky.cy + sky.r * 0.6 }]
    }
    return stars
  }, [camera, focusId, stars, subjectById])
  const fitKey = `${camera}|${focusId}|${fitPoints.map(p => `${p.x},${p.y}`).join(' ')}`
  const fitted = useRef<{ key: string; w: number; h: number } | null>(null)

  useLayoutEffect(() => {
    if (!size) return
    const before = fitted.current
    fitted.current = { key: fitKey, w: size.w, h: size.h }
    if (before && before.key === fitKey && before.w === size.w && before.h === size.h) return
    const narrow = size.w < 600
    const target = camera === 'fixed'
      ? frame([], size, insetRef.current)
      : frame(fitPoints, size, insetRef.current, { margin: narrow ? 28 : 72, maxZ: Math.min(limitsRef.current.max, 1.1) })
    // A new focus eases there; the first look and a new screen size just show it.
    move(target, before && before.key !== fitKey ? 'ease' : 'live')
  }, [fitKey, size, camera]) // fitPoints is in fitKey; a new inset alone doesn't frame again (reveal keeps the pick clear)

  /** Moves the camera as little as needed to bring a star clear of the page's panels. */
  const reveal = (id: number, how: Motion) => {
    const s = stars.find(x => x.id === id)
    const c = camRef.current
    const sz = sizeRef.current
    if (!s || !c || !sz || !movable) return
    const ins = insetRef.current
    const m = Math.min(56, (sz.w - ins.left - ins.right) / 4, (sz.h - ins.top - ins.bottom) / 4)
    const lo = { x: ins.left + m, y: ins.top + m }
    const hi = { x: sz.w - ins.right - m, y: sz.h - ins.bottom - m }
    if (lo.x > hi.x || lo.y > hi.y) return
    const sx = c.tx + s.x * c.z
    const sy = c.ty + s.y * c.z
    const dx = sx < lo.x ? lo.x - sx : sx > hi.x ? hi.x - sx : 0
    const dy = sy < lo.y ? lo.y - sy : sy > hi.y ? hi.y - sy : 0
    if (dx || dy) move({ tx: c.tx + dx, ty: c.ty + dy, z: c.z }, how)
  }
  const revealRef = useRef(reveal)
  revealRef.current = reveal
  useEffect(() => {
    if (selected != null) revealRef.current(selected, 'ease')
  }, [selected, inset])

  const zoomBy = (factor: number) => {
    const c = camRef.current
    const sz = sizeRef.current
    if (!c || !sz) return
    const ins = insetRef.current
    const at = { x: ins.left + (sz.w - ins.left - ins.right) / 2, y: ins.top + (sz.h - ins.top - ins.bottom) / 2 }
    const z = clamp(c.z * factor, limits.min, limits.max)
    move(clampPan(zoomAt(c, z, at), sz, ins), 'quick')
  }

  // ---------- gestures: drag to pan, two fingers to pinch, the wheel to zoom ----------

  const gesture = useRef<Gesture | null>(null)
  const dragged = useRef(false)
  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = rootRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    dragged.current = false
    if (!movable || !camRef.current || (e.pointerType === 'mouse' && e.button !== 0)) return
    if ((e.target as Element).closest('.sm-zoom')) return
    const p = local(e)
    const pts = gesture.current?.pts ?? new Map<number, Point>()
    pts.set(e.pointerId, p)
    if (pts.size === 1) gesture.current = { pts, start: camRef.current, a: p, b: null, moved: false }
    else if (pts.size === 2) {
      const [a, b] = [...pts.values()]
      gesture.current = { pts, start: camRef.current, a, b, moved: true }
      for (const id of pts.keys()) rootRef.current!.setPointerCapture(id)
    }
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current
    const sz = sizeRef.current
    if (!g || !sz || !g.pts.has(e.pointerId)) return
    const p = local(e)
    g.pts.set(e.pointerId, p)
    const ins = insetRef.current
    if (g.pts.size === 1) {
      const dx = p.x - g.a.x
      const dy = p.y - g.a.y
      if (!g.moved && Math.hypot(dx, dy) < 6) return
      if (!g.moved) {
        g.moved = true
        rootRef.current!.setPointerCapture(e.pointerId)
      }
      move(clampPan({ tx: g.start.tx + dx, ty: g.start.ty + dy, z: g.start.z }, sz, ins), 'live', false)
    } else if (g.b) {
      const [a, b] = [...g.pts.values()]
      const from = mid(g.a, g.b)
      const to = mid(a, b)
      const z = clamp(g.start.z * (dist(a, b) / Math.max(1, dist(g.a, g.b))), limits.min, limits.max)
      const zoomed = zoomAt(g.start, z, from)
      move(clampPan({ tx: zoomed.tx + to.x - from.x, ty: zoomed.ty + to.y - from.y, z }, sz, ins), 'live', false)
    }
  }

  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current
    if (!g || !g.pts.has(e.pointerId)) return
    g.pts.delete(e.pointerId)
    if (g.moved) dragged.current = true
    if (g.pts.size === 1 && camRef.current) {
      // A pinch with one finger lifted goes on as a drag from where it is.
      const [p] = [...g.pts.values()]
      gesture.current = { pts: g.pts, start: camRef.current, a: p, b: null, moved: true }
    } else if (g.pts.size === 2 && camRef.current) {
      // A third finger lifted: the pinch goes on from the two still down.
      const [a, b] = [...g.pts.values()]
      gesture.current = { pts: g.pts, start: camRef.current, a, b, moved: true }
    } else if (g.pts.size === 0) {
      gesture.current = null
      if (g.moved && camRef.current) setSettled(camRef.current)
    }
  }

  // A drag that ends on a star is not a pick; a tap on empty sky is a tap on the background.
  const onClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    if (!dragged.current) return
    dragged.current = false
    e.stopPropagation()
    e.preventDefault()
  }
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!(e.target as Element).closest('.sm-star, .sm-zoom')) onBackground?.()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!movable || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === '+' || e.key === '=') zoomBy(1.4)
    else if (e.key === '-' || e.key === '_') zoomBy(1 / 1.4)
    else return
    e.preventDefault()
  }

  useEffect(() => {
    const el = rootRef.current
    if (!el || !movable) return
    let rest = 0
    const wheel = (e: WheelEvent) => {
      const c = camRef.current
      const sz = sizeRef.current
      if (!c || !sz) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * sz.h : e.deltaY
      const { min, max } = limitsRef.current
      const z = clamp(c.z * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015)), min, max)
      move(clampPan(zoomAt(c, z, { x: e.clientX - r.left, y: e.clientY - r.top }), sz, insetRef.current), 'live', false)
      window.clearTimeout(rest)
      rest = window.setTimeout(() => camRef.current && setSettled(camRef.current), 160)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', wheel)
      window.clearTimeout(rest)
    }
  }, [movable])

  // ---------- the drawing ----------

  const lines = useMemo(() => constellationLines(stars), [stars])
  const groups = useMemo(() => {
    const ids = [...subjects.map(s => s.id), ...stars.map(s => s.subjectId).filter(id => !subjectById.has(id))]
    const unique = [...new Set(ids)]
    // The focused constellation is drawn last, over the shadowed ones.
    return [...unique.filter(id => id !== focusId), ...unique.filter(id => id === focusId)]
  }, [subjects, stars, subjectById, focusId])

  const world = useMemo(() => {
    const at = new Map(stars.map(s => [s.id, s]))
    return (
      <svg className="sm-svg" width={PLANE.w} height={PLANE.h} viewBox={`0 0 ${PLANE.w} ${PLANE.h}`} focusable="false">
        <defs>
          {groups.map(id => (
            <radialGradient key={id} id={`${uid}-glow-${id}`}>
              <stop offset="0" stopColor={colourOf(id)} stopOpacity={0.3} />
              <stop offset="0.55" stopColor={colourOf(id)} stopOpacity={0.12} />
              <stop offset="1" stopColor={colourOf(id)} stopOpacity={0} />
            </radialGradient>
          ))}
        </defs>
        {groups.map(id => {
          const own = stars.filter(s => s.subjectId === id)
          const colour = colourOf(id)
          const path = lines.filter(l => l.subjectId === id).map(l => {
            const a = at.get(l.a)!
            const b = at.get(l.b)!
            return `M${a.x} ${a.y}L${b.x} ${b.y}`
          }).join('')
          const glow = glowOf(own, subjectById.get(id))
          const sorted = [...own].sort((a, b) => DRAW_ORDER.indexOf(a.star.stage) - DRAW_ORDER.indexOf(b.star.stage))
          return (
            <g key={id} className={focusId != null && id !== focusId ? 'sm-con sm-dim' : 'sm-con'}>
              {glow && <circle className="sm-glow" cx={glow.x} cy={glow.y} r={glow.r} fill={`url(#${uid}-glow-${id})`} opacity={id === focusId ? 1 : 0} />}
              {path && <path className="sm-lines" d={path} stroke={colour} />}
              {sorted.map(s => (
                <StarMark key={s.id} stage={s.star.stage} x={s.x} y={s.y} fade={s.star.fade} life={s.star.life} tint={colour} seed={s.id} />
              ))}
            </g>
          )
        })}
      </svg>
    )
  }, [stars, groups, lines, focusId, uid, subjectById]) // colourOf reads subjectById

  // ---------- labels ----------

  const layout = useMemo(() => {
    const placed = new Map<number, { side: string; w: number; lines: number; sub: string }>()
    const tags: { id: number; x: number; y: number; w: number; code: string; name: string; colour: string }[] = []
    if (!settled || !size || labels === 'none') return { placed, tags }
    const z = settled.z
    void fontLoaded // measured again once the font is in
    const shown = (id: number) => focusId == null || id === focusId

    // Each constellation's name, just above and left of its stars (its region while it has none).
    const obstacles: (Box & { stage?: Stage })[] = []
    const ins = inset
    const free = { left: ins.left, top: ins.top, right: size.w - ins.right, bottom: size.h - ins.bottom } // on screen
    for (const id of groups) {
      const sub = subjectById.get(id)
      if (!sub || !shown(id)) continue
      const own = stars.filter(s => s.subjectId === id)
      let left: number
      let top: number
      if (own.length) {
        left = Math.min(...own.map(s => s.x - LABEL_R[s.star.stage]))
        top = Math.min(...own.map(s => s.y - LABEL_R[s.star.stage]))
      } else if (sub.sky && sub.sky.r) {
        left = sub.sky.cx - sub.sky.r * 0.6
        top = sub.sky.cy - sub.sky.r * 0.6
      } else continue
      const h = type.codeLine + (sub.name ? type.fullLine : 0)
      const y = top - 6 / z
      // On screen it must sit in the open sky, and its name is cut short where the sky ends.
      const sx = settled.tx + left * z
      const sy = settled.ty + y * z
      if (sx < free.left - 4 || sy - h < free.top || sy > free.bottom) continue
      const w = Math.min(type.tagW, free.right - sx - 4,
        Math.ceil(Math.max(measure(sub.code, 700, type.code), sub.name ? measure(sub.name, 500, type.full) : 0)) + 4)
      if (w < measure(sub.code, 700, type.code)) continue
      const box = { x: left, y: y - h / z, w: w / z, h: h / z }
      if (obstacles.some(o => o.x < box.x + box.w && box.x < o.x + o.w && o.y < box.y + box.h && box.y < o.y + o.h)) continue
      obstacles.push(box)
      tags.push({ id, x: left, y, w, code: sub.code, name: sub.name, colour: readableColour(sub.colour) })
    }

    // Labels for the stars this map names, clear of the names above, of every star's bright middle and of the panels.
    const items: (LabelItem & { lines: number; sub: string })[] = []
    for (const s of stars) {
      const stage = s.star.stage
      if (shown(s.subjectId)) {
        // The picked star's whole ring is kept clear by every label; any other star's middle by labels as urgent or less.
        if (s.id === selected) {
          const c = ringPx(stage, z) / z
          obstacles.push({ x: s.x - c, y: s.y - c, w: 2 * c, h: 2 * c })
        } else {
          const c = Math.max(CORE_R[stage], 6 / z)
          obstacles.push({ x: s.x - c, y: s.y - c, w: 2 * c, h: 2 * c, stage })
        }
      }
      const named = s.id === selected || (shown(s.subjectId) && (
        labels === 'urgent' ? stage === 'dying' || stage === 'nova' : labels === 'all' || focusId != null))
      if (!named) continue
      const sub = stage === 'dying' || stage === 'nova' ? countdownText(s.star, now, { short: true }) : ''
      const nameW = measure(s.name, 600, type.name)
      const lineCount = nameW > type.maxW ? 2 : 1
      const w = Math.ceil(Math.min(type.maxW, Math.max(nameW, sub ? measure(sub, 500, type.sub) : 0))) + 4
      const h = lineCount * type.nameLine + (sub ? type.subLine : 0)
      // The picked star's label keeps outside the ring round it, even as the ring swells (skymap.css, .sm-sel).
      const r = s.id === selected ? (ringPx(stage, z) + 6) / z : LABEL_R[stage]
      const tie = stage === 'dying' || stage === 'giant' || stage === 'nova' ? urgency(s) : 0
      items.push({ id: s.id, x: s.x, y: s.y, r, w, h, stage, tie, lines: lineCount, sub })
    }
    const bounds = {
      x: (ins.left - settled.tx) / z, y: (ins.top - settled.ty) / z,
      w: (size.w - ins.left - ins.right) / z, h: (size.h - ins.top - ins.bottom) / z,
    }
    // A star's own middle is inside its own label's clearance, so each label can be checked against them all.
    const result = placeLabels(items, { z, selected, gap: 4, space: 6, obstacles, bounds })
    for (const it of items) {
      const p = result.get(it.id)
      if (p) placed.set(it.id, { side: p.side, w: it.w, lines: it.lines, sub: it.sub })
    }
    return { placed, tags }
  }, [settled, size, labels, stars, groups, subjectById, focusId, selected, type, fontLoaded, inset, now])

  // Buttons in reading order, constellation by constellation: the order Tab goes through them.
  const order = useMemo(() => {
    const rank = new Map(groups.map((id, i) => [id, id === focusId ? -1 : i]))
    return [...stars].sort((a, b) => (rank.get(a.subjectId) ?? 0) - (rank.get(b.subjectId) ?? 0) || a.y - b.y || a.x - b.x)
  }, [stars, groups, focusId])

  const style = {
    ...(cam ? { '--cam-x': `${cam.tx}px`, '--cam-y': `${cam.ty}px`, '--cam-z': cam.z } : {}),
    '--sm-name': `${type.name}px`, '--sm-name-line': `${type.nameLine}px`, '--sm-sub': `${type.sub}px`, '--sm-sub-line': `${type.subLine}px`,
    '--sm-code': `${type.code}px`, '--sm-code-line': `${type.codeLine}px`, '--sm-full': `${type.full}px`, '--sm-full-line': `${type.fullLine}px`,
  } as CSSProperties

  return (
    <div
      ref={rootRef}
      className={className ? `sm ${className}` : 'sm'}
      style={style}
      data-motion={motion}
      data-ready={cam ? undefined : 'no'}
      data-movable={movable || undefined}
      role={interactive ? 'group' : 'img'}
      aria-label={label}
      onPointerDown={movable ? onPointerDown : undefined}
      onPointerMove={movable ? onPointerMove : undefined}
      onPointerUp={movable ? onPointerEnd : undefined}
      onPointerCancel={movable ? onPointerEnd : undefined}
      onClickCapture={movable ? onClickCapture : undefined}
      onClick={interactive ? onClick : undefined}
      onKeyDown={movable ? onKeyDown : undefined}
    >
      <div className="sm-world" aria-hidden="true">{world}</div>
      <div className="sm-overlay">
        {layout.tags.map(t => (
          <div key={t.id} className="sm-tag" aria-hidden="true" style={{ '--x': t.x, '--y': t.y, '--c': t.colour, maxWidth: t.w } as CSSProperties}>
            <b>{t.code}</b>
            {t.name && <span>{t.name}</span>}
          </div>
        ))}
        {picked && (
          <div className="sm-sel" aria-hidden="true" style={{ '--sel-x': picked.x, '--sel-y': picked.y, '--sel-r': LABEL_R[picked.star.stage] } as CSSProperties} />
        )}
        {order.map(s => {
          const p = layout.placed.get(s.id)
          const text = p && (
            <span className="sm-label" data-side={p.side} style={{ width: p.w }}>
              <span className="sm-name" data-lines={p.lines}>{s.name}</span>
              {p.sub && <small>{p.sub}</small>}
            </span>
          )
          const look = { '--x': s.x, '--y': s.y, '--r': LABEL_R[s.star.stage], '--hit': CORE_R[s.star.stage] * 2 } as CSSProperties
          if (!interactive) return text ? <div key={s.id} className="sm-star" data-stage={s.star.stage} style={look} aria-hidden="true">{text}</div> : null
          const shadowed = focusId != null && s.subjectId !== focusId
          return (
            <button
              key={s.id}
              type="button"
              className="sm-star"
              data-stage={s.star.stage}
              data-dim={shadowed || undefined}
              style={look}
              aria-label={starAriaLabel(s.name, s.star, now)}
              aria-current={s.id === selected ? 'true' : undefined}
              tabIndex={shadowed ? -1 : 0}
              onClick={() => onPick?.(s.id)}
              onFocus={() => reveal(s.id, 'quick')}
            >
              {text}
            </button>
          )
        })}
      </div>
      {movable && cam && (
        <div className="sm-zoom">
          <button type="button" aria-label="Zoom in" disabled={cam.z >= limits.max - 1e-6} onClick={() => zoomBy(1.4)}>+</button>
          <button type="button" aria-label="Zoom out" disabled={cam.z <= limits.min + 1e-6} onClick={() => zoomBy(1 / 1.4)}>−</button>
        </div>
      )}
    </div>
  )
}

/** The faint glow behind a constellation in focus: round its stars, or its region while it has none. */
function glowOf(own: SkyStar[], subject: Subject | undefined): { x: number; y: number; r: number } | null {
  if (own.length) {
    const xs = own.map(s => s.x)
    const ys = own.map(s => s.y)
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: Math.max(x1 - x0, y1 - y0) / 2 + 170 }
  }
  return subject?.sky?.r ? { x: subject.sky.cx, y: subject.sky.cy, r: subject.sky.r + 80 } : null
}
