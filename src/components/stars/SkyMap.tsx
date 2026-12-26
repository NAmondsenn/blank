import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, FocusEvent, KeyboardEvent, MouseEvent, PointerEvent } from 'react'
import type { SkyStar, Stage, Subject } from '../../lib/types'
import { CORE_R, HOLD, LABEL_R, PLANE, constellationLines, skyBounds, lineZoom, mapKeyTarget, nextUp, readingOrder, ringPx, scaleLabels, skyLabels, starAriaLabel } from '../../lib/sky'
import type { Box, CameraMode, Inset, LabelMode, LabelType, Point, TagMode } from '../../lib/sky'
import { useSize } from '../../lib/hooks'
import { StarMark } from './Star'
import { useSkyCamera } from './useSkyCamera'
import type { Motion } from './useSkyCamera'
import './skymap.css'

// The sky as a map: one SVG of the 1600 x 1000 plane (each constellation's lines and its stars) under a camera
// (useSkyCamera), and over it a layer of real buttons, one per star, carrying the labels, which keep their size at any
// zoom and never collide (skyLabels). Tab reaches the map once; the arrow keys go from star to star, and Page Up and
// Page Down, Home and End through all of them in reading order.
//
// Used by the expanded sky, the home window, the phone's hero and the visitors' made-up sky (no buttons).

export type SkyLabels = LabelMode
export type SkyCamera = CameraMode

type Props = {
  stars: SkyStar[]
  subjects: Subject[]
  /** A subject to bring forward: the others' stars stay where they are, quieter (.sm-dim), and their labels hide. */
  focus?: number | null
  selected?: number | null
  /** all: every star's label that fits (the focused constellation's only, when there is one); urgent: dying stars and
   * supernovas; focus: the focused constellation's; pointed: only the star pointed at, or reached with the keyboard;
   * none. The selected star's label always shows. */
  labels?: SkyLabels
  /** fit-all frames every star whatever the focus; fit-focus the focused constellation (every star without one), no
   * closer than focusZoom times the whole sky; fill frames every star, its mark and its name, as large as they go, so
   * a small sky fills the map and it widens as topics are added; fixed shows the plane. fill and fixed can't be moved. */
  camera?: SkyCamera
  /** For fit-focus: how much closer than the whole sky the camera may go, so the neighbours stay in view. */
  focusZoom?: number
  /** For fit-all and fit-focus: the zoom they come no further out than, so the stars keep their room on screen and a
   * sky too big for it opens on the constellation of the star to do next, the rest a drag away. */
  minFit?: number
  /** Another number frames the sky again, wherever it has been dragged. */
  fitAgain?: number
  /** Stars are buttons; the camera can move unless it is fixed. Without it the map is a picture. */
  interactive?: boolean
  /** For a map on a page that scrolls (Tonight's window and a phone's hero): the camera frames as asked but never
   * follows a drag, a pinch or the wheel, so a swipe over the map scrolls the page. */
  still?: boolean
  /** How much larger than usual the labels are drawn (scaleLabels): Tonight's window, whose few labels lead the page. */
  labelScale?: number
  /** How constellations are named: code and name, the code alone, or not at all (the page names it itself). */
  tags?: TagMode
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
const FONT = '"Jost Variable", system-ui, sans-serif'
const DRAW_ORDER: Stage[] = ['remnant', 'new', 'nova', 'giant', 'dying', 'cooling', 'shining']
const UNKNOWN_COLOUR = '#a3a8cf'

// Label type on a wide map and a narrow one (a phone), in pixels. skymap.css sets the same from these.
const WIDE: LabelType = { name: 14, nameLine: 17, sub: 12, subLine: 15, maxW: 190, code: 15, codeLine: 19, full: 12.5, fullLine: 16, tagW: 260 }
const NARROW: LabelType = { name: 12.5, nameLine: 15, sub: 10.5, subLine: 13, maxW: 140, code: 13.5, codeLine: 17, full: 11, fullLine: 14, tagW: 200 }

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
function useFontLoaded(type: LabelType): number {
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

export function SkyMap({
  stars, subjects, focus = null, selected = null, labels = 'all', camera = 'fit-focus', focusZoom, minFit, fitAgain, interactive = true, still = false,
  labelScale = 1, tags = 'full', onPick, onBackground, inset: insetProp = NO_INSET, label = 'Your sky', className,
}: Props) {
  // The same inset as a new object each render would place the labels again each render: keep it while it is equal.
  const insetKey = `${insetProp.top} ${insetProp.right} ${insetProp.bottom} ${insetProp.left}`
  const inset = useMemo(() => insetProp, [insetKey])
  const rootRef = useRef<HTMLDivElement>(null)
  const zoomRef = useRef<HTMLDivElement>(null)
  const size = useSize(rootRef)
  const uid = useId().replace(/[^\w-]/g, '')
  const movable = interactive && camera !== 'fixed' && camera !== 'fill' && !still
  const base = size && size.w < 600 ? NARROW : WIDE
  const type = useMemo(() => (labelScale === 1 ? base : scaleLabels(base, labelScale)), [base, labelScale])
  const fontLoaded = useFontLoaded(type)
  const now = useMemo(() => Date.now(), [stars])

  const subjectById = useMemo(() => new Map(subjects.map(s => [s.id, s])), [subjects])
  const focusId = focus != null && subjectById.has(focus) ? focus : null
  const picked = stars.find(s => s.id === selected) ?? null

  // What the camera frames for the focus: its stars, or its region while it has none.
  const focusPoints = useMemo<Point[]>(() => {
    if (focusId == null) return []
    const own = stars.filter(s => s.subjectId === focusId)
    if (own.length) return own
    const sky = subjectById.get(focusId)?.sky
    return sky && sky.r ? [{ x: sky.cx - sky.r * 0.6, y: sky.cy - sky.r * 0.6 }, { x: sky.cx + sky.r * 0.6, y: sky.cy + sky.r * 0.6 }] : []
  }, [focusId, stars, subjectById])

  // What it frames for the whole sky: the stars, or to fill the map each star's mark with the room its name keeps to.
  const all = useMemo<Point[]>(() => camera !== 'fill' ? stars : stars.flatMap(s => {
    const r = LABEL_R[s.star.stage]
    return [{ x: s.x - r, y: s.y - r }, { x: s.x + r, y: s.y + r }]
  }), [camera, stars])

  // The zoom control's box on the map, which labels and a picked star keep clear of.
  const [zoomBox, setZoomBox] = useState<Box | null>(null)
  const avoid = useMemo(() => (zoomBox ? [zoomBox] : []), [zoomBox])
  // The sky the camera moves over: every star and every subject's region, for the sky has no edge.
  const bounds = useMemo(() => skyBounds([
    ...stars,
    ...subjects.flatMap(s => (s.sky && s.sky.r ? [{ x: s.sky.cx - s.sky.r, y: s.sky.cy - s.sky.r }, { x: s.sky.cx + s.sky.r, y: s.sky.cy + s.sky.r }] : [])),
  ]), [stars, subjects])
  // Where a sky too big to show whole opens: the constellation of the star to do next (the one the card's button names).
  const homePoints = useMemo<Point[]>(() => {
    const next = nextUp(stars, subjects, now)
    return next ? stars.filter(s => s.subjectId === next.star.subjectId) : []
  }, [stars, subjects, now])
  const view = useSkyCamera({ rootRef, size, inset, mode: camera, all, focus: focusPoints, home: homePoints, focusZoom, minFit, fitAgain, bounds, movable, avoid })
  const { cam, settled, limits } = view
  // The lines' width follows the camera only once it settles: while it moves, the world is a layer the
  // compositor carries and nothing in it is drawn again each frame. Kept from render to render, as React allows.
  const [lineZ, setLineZ] = useState<number | null>(null)
  const nextLineZ = cam ? lineZoom(lineZ, cam.z, view.moving) : lineZ
  if (nextLineZ !== lineZ) setLineZ(nextLineZ)
  useLayoutEffect(() => {
    const el = zoomRef.current
    const root = rootRef.current
    if (!el || !root) {
      setZoomBox(null)
      return
    }
    const r = el.getBoundingClientRect()
    const o = root.getBoundingClientRect()
    const next = { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height }
    setZoomBox(b => (b && b.x === next.x && b.y === next.y && b.w === next.w && b.h === next.h ? b : next))
  }, [size, inset, movable, cam != null])

  // ---------- the drawing ----------

  const lines = useMemo(() => constellationLines(stars), [stars])
  // Constellations in a steady order: moving the focused one would restart its stars' animations.
  const groups = useMemo(
    () => [...new Set([...subjects.map(s => s.id), ...stars.map(s => s.subjectId)])],
    [subjects, stars],
  )

  const world = useMemo(() => {
    const at = new Map(stars.map(s => [s.id, s]))
    const colourOf = (id: number) => subjectById.get(id)?.colour ?? UNKNOWN_COLOUR
    return (
      <svg className="sm-svg" width={PLANE.w} height={PLANE.h} viewBox={`0 0 ${PLANE.w} ${PLANE.h}`} focusable="false">
        {groups.map(id => {
          const own = stars.filter(s => s.subjectId === id)
          const colour = colourOf(id)
          const path = lines.filter(l => l.subjectId === id).map(l => {
            const a = at.get(l.a)!
            const b = at.get(l.b)!
            return `M${a.x} ${a.y}L${b.x} ${b.y}`
          }).join('')
          const sorted = [...own].sort((a, b) => DRAW_ORDER.indexOf(a.star.stage) - DRAW_ORDER.indexOf(b.star.stage))
          return (
            <g key={id} className={focusId != null && id !== focusId ? 'sm-con sm-dim' : 'sm-con'}>
              {path && <path className="sm-lines" d={path} stroke={colour} />}
              {sorted.map(s => {
                const { from, most } = HOLD[s.star.stage]
                return (
                  <g key={s.id} className="sm-mark" style={{ '--from': from, '--most': most, transformOrigin: `${s.x}px ${s.y}px` } as CSSProperties}>
                    <StarMark stage={s.star.stage} x={s.x} y={s.y} fade={s.star.fade} life={s.star.life} seed={s.id} />
                  </g>
                )
              })}
            </g>
          )
        })}
      </svg>
    )
  }, [stars, groups, lines, focusId, subjectById])

  // ---------- labels, names and the buttons ----------

  // With labels 'pointed', the star under the mouse, else the one the keyboard is on. A finger can't point without
  // tapping, and a tap picks the star.
  const [hovered, setHovered] = useState<number | null>(null)
  const [keyed, setKeyed] = useState<number | null>(null)
  const pointed = hovered ?? keyed
  const starOf = (el: EventTarget) => {
    const id = (el as Element).closest<HTMLElement>('.sm-star')?.dataset.id
    return id ? Number(id) : null
  }
  const pointing = interactive && labels === 'pointed' ? {
    onPointerOver: (e: PointerEvent<HTMLDivElement>) => { if (e.pointerType !== 'touch') setHovered(starOf(e.target)) },
    onPointerLeave: () => setHovered(null),
    onFocus: (e: FocusEvent<HTMLDivElement>) => { if (e.target.matches(':focus-visible')) setKeyed(starOf(e.target)) },
    onBlur: () => setKeyed(null),
  } : {}

  const layout = useMemo(() => {
    void fontLoaded // measured again once the font is in
    if (!settled || !size) return { labels: new Map(), names: [] }
    return skyLabels({ stars, subjects, focus: focusId, selected, mode: labels, cam: settled, view: size, inset, type, measure, now, avoid, tags, pointed })
  }, [settled, size, labels, pointed, stars, subjects, focusId, selected, type, fontLoaded, inset, now, avoid, tags])

  // Buttons in reading order, constellation by constellation (the focused one first): the order a screen reader reads
  // them in. Tab reaches one of those in front (`reachable`), the map's keys the rest.
  const order = useMemo(() => {
    const rank = new Map(groups.map((id, i) => [id, id === focusId ? -1 : i]))
    return [...stars].sort((a, b) => (rank.get(a.subjectId) ?? 0) - (rank.get(b.subjectId) ?? 0) || a.y - b.y || a.x - b.x)
  }, [stars, groups, focusId])
  const reachable = useMemo(() => readingOrder(stars, groups, focusId), [stars, groups, focusId])
  const [roving, setRoving] = useState<number | null>(null)
  useEffect(() => { if (selected != null) setRoving(selected) }, [selected])
  const inReach = (id: number | null) => id != null && reachable.some(s => s.id === id)
  const rovingId = inReach(roving) ? roving : inReach(selected) ? selected : reachable[0]?.id ?? null

  // The buttons don't follow the camera in React (skymap.css places them from its variables), so the list is only
  // made again when the labels, the focus, the pick or the star Tab reaches change, not on every frame of a drag.
  const buttonRefs = useRef(new Map<number, HTMLElement>())
  const pickRef = useRef(onPick)
  pickRef.current = onPick
  const revealRef = useRef<(id: number, how: Motion) => void>(() => undefined)
  revealRef.current = (id: number, how: Motion) => {
    const s = stars.find(x => x.id === id)
    // The picked star keeps its whole ring clear of the zoom control.
    if (s) view.reveal(s, how, id === selected && cam ? ringPx(s.star.stage, cam.z) + 8 : 28)
  }
  // The picked star is kept clear of the page's panels and the zoom control: when it is picked, and when they change.
  useEffect(() => {
    if (selected != null) revealRef.current(selected, 'ease')
  }, [selected, inset, avoid])
  const buttons = useMemo(() => order.map(s => {
    const p = layout.labels.get(s.id)
    const text = p && (
      <span className={labels === 'pointed' ? 'sm-label sm-tip' : 'sm-label'} data-side={p.side} style={{ width: p.w }}>
        <span className="sm-name" data-lines={p.lines}>{s.name}</span>
        {p.sub && <small>{p.sub}</small>}
      </span>
    )
    const look = { '--x': s.x, '--y': s.y, '--r': LABEL_R[s.star.stage], '--least': HOLD[s.star.stage].label, '--hit': CORE_R[s.star.stage] * 2 } as CSSProperties
    if (!interactive) return text ? <div key={s.id} className="sm-star" data-stage={s.star.stage} style={look} aria-hidden="true">{text}</div> : null
    const shadowed = focusId != null && s.subjectId !== focusId
    return (
      <button
        key={s.id}
        ref={el => { if (el) buttonRefs.current.set(s.id, el); else buttonRefs.current.delete(s.id) }}
        type="button"
        className="sm-star"
        data-id={s.id}
        data-stage={s.star.stage}
        data-dim={shadowed || undefined}
        style={look}
        aria-label={starAriaLabel(s.name, s.star, now)}
        aria-current={s.id === selected ? 'true' : undefined}
        tabIndex={s.id === rovingId ? 0 : -1}
        onClick={() => pickRef.current?.(s.id)}
        onFocus={() => {
          if (!shadowed) setRoving(s.id)
          revealRef.current(s.id, 'quick')
        }}
      >
        {text}
      </button>
    )
  }), [order, layout, labels, interactive, focusId, selected, rovingId, now])

  const names = useMemo(() => layout.names.map(t => (
    <div key={t.id} className="sm-tag" aria-hidden="true" style={{ '--x': t.x, '--y': t.y, '--c': t.colour, width: t.w } as CSSProperties}>
      <b>{t.code}</b>
      {t.name && <span>{t.name}</span>}
    </div>
  )), [layout])

  // ---------- keys and taps ----------

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    if (target.classList.contains('sm-star') && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      const next = mapKeyTarget(reachable, Number(target.dataset.id), e.key)
      if (next !== undefined) {
        e.preventDefault()
        if (next != null) {
          setRoving(next)
          // A camera that moves brings the star into view itself. One that can't (a map on a page that scrolls) leaves
          // that to the page, which scrolls to it; the map itself never scrolls (.sm clips).
          buttonRefs.current.get(next)?.focus({ preventScroll: movable })
        }
        return
      }
    }
    view.handlers.onKeyDown(e)
  }
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!(e.target as Element).closest('.sm-star, .sm-zoom')) onBackground?.()
  }

  const atMax = !!cam && cam.z >= limits.max - 1e-6
  const atMin = !!cam && cam.z <= limits.min + 1e-6
  const style = {
    ...(cam ? { '--cam-x': `${cam.tx}px`, '--cam-y': `${cam.ty}px`, '--cam-z': cam.z, '--line-z': nextLineZ } : {}),
    '--sm-name': `${type.name}px`, '--sm-name-line': `${type.nameLine}px`, '--sm-sub': `${type.sub}px`, '--sm-sub-line': `${type.subLine}px`,
    '--sm-code': `${type.code}px`, '--sm-code-line': `${type.codeLine}px`, '--sm-full': `${type.full}px`, '--sm-full-line': `${type.fullLine}px`,
  } as CSSProperties

  return (
    <div
      ref={rootRef}
      className={className ? `sm ${className}` : 'sm'}
      style={style}
      data-motion={view.motion}
      data-moving={view.moving || undefined}
      data-ready={cam ? undefined : 'no'}
      data-movable={movable || undefined}
      role={interactive ? 'group' : 'img'}
      aria-label={label}
      aria-describedby={interactive ? `${uid}-keys` : undefined}
      onPointerDown={movable ? view.handlers.onPointerDown : undefined}
      onPointerMove={movable ? view.handlers.onPointerMove : undefined}
      onPointerUp={movable ? view.handlers.onPointerUp : undefined}
      onPointerCancel={movable ? view.handlers.onPointerCancel : undefined}
      onClickCapture={movable ? view.handlers.onClickCapture : undefined}
      onClick={interactive ? onClick : undefined}
      onKeyDown={interactive ? onKeyDown : undefined}
      {...pointing}
    >
      <div className="sm-world" aria-hidden="true">{world}</div>
      <div className="sm-overlay">
        {names}
        {picked && (
          <div className="sm-sel" aria-hidden="true" style={{ '--sel-x': picked.x, '--sel-y': picked.y, '--sel-r': LABEL_R[picked.star.stage] } as CSSProperties} />
        )}
        {buttons}
      </div>
      {interactive && (
        <span id={`${uid}-keys`} className="sr-only">
          {`Arrow keys move between stars. Page Up and Page Down go through them in order, Home and End to the first and last.${movable ? ' Plus and minus zoom.' : ''}`}
        </span>
      )}
      {movable && cam && (
        <div className="sm-zoom" ref={zoomRef}>
          <button type="button" aria-label="Zoom in" aria-disabled={atMax || undefined} onClick={() => { if (!atMax) view.zoomBy(1.4) }}>+</button>
          <button type="button" aria-label="Zoom out" aria-disabled={atMin || undefined} onClick={() => { if (!atMin) view.zoomBy(1 / 1.4) }}>−</button>
        </div>
      )}
    </div>
  )
}
