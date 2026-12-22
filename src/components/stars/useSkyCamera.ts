import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, PointerEvent, RefObject } from 'react'
import { cameraTarget, clampPan, frame, zoomAt } from '../../lib/sky'
import type { Box, Camera, CameraMode, Inset, Point, Size } from '../../lib/sky'

// The sky map's camera: three numbers, where the plane's 0,0 is on screen and how many pixels a unit of it takes. It
// frames what cameraTarget says (every star, the focus within its cap, or the whole plane), easing there when that
// changes; keeps a picked star clear of the page's panels and of the zoom control; and moves under drag, two-finger
// pinch, the wheel, the zoom buttons and + and -. `settled` is the camera the labels are placed for (it changes when a
// gesture ends, not on every frame); `moving` is true while it eases or follows a gesture, for will-change.

export type Motion = 'live' | 'ease' | 'quick'
const EASE_MS: Record<Exclude<Motion, 'live'>, number> = { ease: 700, quick: 280 }

type Gesture = { pts: Map<number, Point>; start: Camera; a: Point; b: Point | null; moved: boolean }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const same = (a: Camera | null, b: Camera) => !!a && Math.abs(a.tx - b.tx) < 0.01 && Math.abs(a.ty - b.ty) < 0.01 && Math.abs(a.z - b.z) < 1e-6
const sameInset = (a: Inset, b: Inset) => a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const key = (pts: readonly Point[]) => pts.map(p => `${p.x},${p.y}`).join(' ')

export function useSkyCamera({ rootRef, size, inset, mode, all, focus, home, focusZoom, minFit, fitAgain = 0, bounds, movable, avoid }: {
  rootRef: RefObject<HTMLDivElement | null>
  size: Size | null
  inset: Inset
  mode: CameraMode
  /** Every star (with fill, their marks), and the points to frame for the focus (its stars, or its region while it has none). */
  all: readonly Point[]
  focus: readonly Point[]
  /** Where a sky too big to show whole at minFit opens when nothing is in focus: the constellation of the star to do next. */
  home: readonly Point[]
  focusZoom?: number
  /** The zoom a fit comes no further out than: a sky too big to show whole at it opens on its home. */
  minFit?: number
  /** Another number frames again, though nothing framed has changed: the page's All, pressed after a drag. */
  fitAgain?: number
  /** The sky the camera can be moved over (skyBounds), and the whole of which it can zoom out to. */
  bounds: Box
  movable: boolean
  /** Screen boxes, in pixels from the map's corner, a picked star is kept clear of (the zoom control). */
  avoid: readonly Box[]
}) {
  const [cam, setCam] = useState<Camera | null>(null)
  const [settled, setSettled] = useState<Camera | null>(null)
  const [motion, setMotion] = useState<Motion>('live')
  const [moving, setMoving] = useState(false)
  const camRef = useRef(cam)
  const sizeRef = useRef(size)
  const insetRef = useRef(inset)
  const avoidRef = useRef(avoid)
  sizeRef.current = size
  insetRef.current = inset
  avoidRef.current = avoid

  const boundsRef = useRef(bounds)
  boundsRef.current = bounds
  const limits = useMemo(() => {
    if (!size) return { min: 0.05, max: 2 }
    const plane = frame([], size, inset).z
    const whole = frame([{ x: bounds.x, y: bounds.y }, { x: bounds.x + bounds.w, y: bounds.y + bounds.h }], size, inset).z
    return { min: whole * 0.85, max: Math.max(1.6, plane * 3) }
  }, [size, inset, bounds.x, bounds.y, bounds.w, bounds.h])
  const limitsRef = useRef(limits)
  limitsRef.current = limits

  // Moving: on while an ease runs or a gesture moves, off once it settles, so the stars are drawn sharp again.
  const still = useRef(0)
  const startMoving = (forMs?: number) => {
    setMoving(true)
    window.clearTimeout(still.current)
    if (forMs != null) still.current = window.setTimeout(() => setMoving(false), forMs)
  }
  const stopMoving = () => {
    window.clearTimeout(still.current)
    setMoving(false)
  }
  useEffect(() => () => window.clearTimeout(still.current), [])

  const move = (next: Camera, how: Motion, settle = true) => {
    camRef.current = next
    setMotion(how)
    setCam(next)
    if (settle) setSettled(next)
    if (how !== 'live') startMoving(EASE_MS[how] + 60)
  }

  // Frame again when what is framed changes (easing there) or the map's size does (at once). With fit-all the focus is
  // not part of it: bringing a constellation forward dims the others where they are. A fixed map shows the plane,
  // whatever the stars. Nothing moves when the camera is already there, so no ease runs for nothing.
  const fitKey = mode === 'fixed' ? 'fixed' : `${mode}|${key(all)}|${mode === 'fit-focus' ? key(focus) : ''}|${key(home)}|${minFit}|${fitAgain}`
  const fitted = useRef<{ key: string; w: number; h: number } | null>(null)
  // The last fit, for a moment: the page's panels may change size because of the same change (a phone's sheet), and
  // the fit is then done again for them. A gesture ends that moment.
  const lastFit = useRef<{ at: number; inset: Inset } | null>(null)
  const targetFor = (sz: Size, ins: Inset) => cameraTarget(mode, all, focus, sz, ins, {
    margin: mode === 'fill' ? 44 : sz.w < 600 ? 28 : 72, // fill: a line of a name, as the marks are framed already
    maxZ: Math.min(limitsRef.current.max, mode === 'fill' ? 1.6 : 1.1), minZ: minFit, focusZoom, home, still: !movable,
  })
  useLayoutEffect(() => {
    if (!size) return
    const before = fitted.current
    fitted.current = { key: fitKey, w: size.w, h: size.h }
    if (before && before.key === fitKey && before.w === size.w && before.h === size.h) return
    const target = targetFor(size, insetRef.current)
    lastFit.current = { at: performance.now(), inset: insetRef.current }
    if (same(camRef.current, target)) return
    move(target, before && before.key !== fitKey ? 'ease' : 'live')
  }, [fitKey, size]) // all, focus, home, minFit and mode are in fitKey; a new inset alone doesn't frame again (reveal keeps the pick clear)
  useLayoutEffect(() => {
    const fit = lastFit.current
    if (!fit || !size || sameInset(fit.inset, inset)) return
    if (performance.now() - fit.at > 1000) {
      lastFit.current = null
      return
    }
    lastFit.current = { at: fit.at, inset }
    const target = targetFor(size, inset)
    if (!same(camRef.current, target)) move(target, 'ease')
  }, [inset])

  // With fit-all, bringing forward a constellation that a zoom or a pan has taken off the screen brings the whole sky
  // back, so it can be seen. One already on screen leaves the camera where it is.
  const focusKey = key(focus)
  const focusSeen = useRef(focusKey)
  useEffect(() => {
    if (focusSeen.current === focusKey) return
    focusSeen.current = focusKey
    const c = camRef.current
    if (mode !== 'fit-all' || !focus.length || !c || !size) return
    const ins = insetRef.current
    const xs = focus.map(p => p.x)
    const ys = focus.map(p => p.y)
    const sx = c.tx + ((Math.min(...xs) + Math.max(...xs)) / 2) * c.z
    const sy = c.ty + ((Math.min(...ys) + Math.max(...ys)) / 2) * c.z
    if (sx >= ins.left && sx <= size.w - ins.right && sy >= ins.top && sy <= size.h - ins.bottom) return
    const target = targetFor(size, ins)
    if (!same(c, target)) move(target, 'ease')
  }, [focusKey])

  /** Moves the camera as little as needed to bring a point of the plane clear of the page's panels, and `room` pixels
   * round it clear of the zoom control. */
  const reveal = (p: Point, how: Motion, room = 28) => {
    const c = camRef.current
    const sz = sizeRef.current
    if (!c || !sz || !movable) return
    const ins = insetRef.current
    const m = Math.min(56, (sz.w - ins.left - ins.right) / 4, (sz.h - ins.top - ins.bottom) / 4)
    const lo = { x: ins.left + m, y: ins.top + m }
    const hi = { x: sz.w - ins.right - m, y: sz.h - ins.bottom - m }
    if (lo.x > hi.x || lo.y > hi.y) return
    const sx = c.tx + p.x * c.z
    const sy = c.ty + p.y * c.z
    let dx = sx < lo.x ? lo.x - sx : sx > hi.x ? hi.x - sx : 0
    let dy = sy < lo.y ? lo.y - sy : sy > hi.y ? hi.y - sy : 0
    for (const b of avoidRef.current) {
      const x = sx + dx
      const y = sy + dy
      const pad = room
      if (x < b.x - pad || x > b.x + b.w + pad || y < b.y - pad || y > b.y + b.h + pad) continue
      // Out of the control's way by the shorter move: to its left, or above it.
      const left = b.x - pad - x
      const up = b.y - pad - y
      if (Math.abs(left) <= Math.abs(up)) dx += left
      else dy += up
    }
    if (dx || dy) move({ tx: c.tx + dx, ty: c.ty + dy, z: c.z }, how)
  }

  const zoomBy = (factor: number) => {
    const c = camRef.current
    const sz = sizeRef.current
    if (!c || !sz) return
    lastFit.current = null // the user's own move: a panel changing size next doesn't frame again over it
    const ins = insetRef.current
    const at = { x: ins.left + (sz.w - ins.left - ins.right) / 2, y: ins.top + (sz.h - ins.top - ins.bottom) / 2 }
    const z = clamp(c.z * factor, limitsRef.current.min, limitsRef.current.max)
    if (z !== c.z) move(clampPan(zoomAt(c, z, at), sz, ins, boundsRef.current), 'quick')
  }

  // ---------- gestures ----------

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
    lastFit.current = null
    const p = local(e)
    const pts = gesture.current?.pts ?? new Map<number, Point>()
    pts.set(e.pointerId, p)
    if (pts.size === 1) gesture.current = { pts, start: camRef.current, a: p, b: null, moved: false }
    else if (pts.size === 2) {
      const [a, b] = [...pts.values()]
      gesture.current = { pts, start: camRef.current, a, b, moved: true }
      for (const id of pts.keys()) rootRef.current!.setPointerCapture(id)
      startMoving()
    }
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current
    const sz = sizeRef.current
    if (!g || !sz || !g.pts.has(e.pointerId)) return
    // A mouse button let go outside the map, before the drag had taken hold of the pointer: the drag is over.
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      onPointerEnd(e)
      return
    }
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
        startMoving()
      }
      move(clampPan({ tx: g.start.tx + dx, ty: g.start.ty + dy, z: g.start.z }, sz, ins, boundsRef.current), 'live', false)
    } else if (g.b) {
      const [a, b] = [...g.pts.values()]
      const from = mid(g.a, g.b)
      const to = mid(a, b)
      const z = clamp(g.start.z * (dist(a, b) / Math.max(1, dist(g.a, g.b))), limitsRef.current.min, limitsRef.current.max)
      const zoomed = zoomAt(g.start, z, from)
      move(clampPan({ tx: zoomed.tx + to.x - from.x, ty: zoomed.ty + to.y - from.y, z }, sz, ins, boundsRef.current), 'live', false)
    }
  }

  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current
    if (!g || !g.pts.has(e.pointerId)) return
    g.pts.delete(e.pointerId)
    if (g.moved) dragged.current = true
    const c = camRef.current
    if (g.pts.size === 1 && c) {
      // A pinch with one finger lifted goes on as a drag from where it is.
      const [p] = [...g.pts.values()]
      gesture.current = { pts: g.pts, start: c, a: p, b: null, moved: true }
    } else if (g.pts.size === 2 && c) {
      // A third finger lifted: the pinch goes on from the two still down.
      const [a, b] = [...g.pts.values()]
      gesture.current = { pts: g.pts, start: c, a, b, moved: true }
    } else if (g.pts.size === 0) {
      gesture.current = null
      if (g.moved && c) setSettled(c)
      stopMoving()
    }
  }

  // A drag that ends on a star is not a pick.
  const onClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    if (!dragged.current) return
    dragged.current = false
    e.stopPropagation()
    e.preventDefault()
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
      lastFit.current = null
      const r = el.getBoundingClientRect()
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * sz.h : e.deltaY
      const { min, max } = limitsRef.current
      const z = clamp(c.z * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015)), min, max)
      move(clampPan(zoomAt(c, z, { x: e.clientX - r.left, y: e.clientY - r.top }), sz, insetRef.current, boundsRef.current), 'live', false)
      startMoving()
      window.clearTimeout(rest)
      rest = window.setTimeout(() => {
        if (camRef.current) setSettled(camRef.current)
        stopMoving()
      }, 160)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', wheel)
      window.clearTimeout(rest)
      stopMoving()
    }
  }, [movable, rootRef]) // move, startMoving and stopMoving only set state and read refs

  return {
    cam, settled, motion, moving, limits, zoomBy, reveal,
    handlers: { onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd, onClickCapture, onKeyDown },
  }
}
