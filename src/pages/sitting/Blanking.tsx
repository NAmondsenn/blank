import { useEffect, useLayoutEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import { BLANK_MS, speckPlan, stripPlan } from '../../lib/sitting'
import type { Speck, WordBox } from '../../lib/sitting'

// Step 2, the blank: "Blank it" and the material goes the Stars way. Every word on screen loses focus and drifts up,
// a speck of light lifting off it, the top of the screen first, all gone in about 1.4 seconds; a bullet goes with its
// line; a picture or a slide blurs and lifts as one while specks rise off it, top first. The material itself is gone at
// once: what drifts is a copy of what was on screen, measured as "Blank it" is pressed and laid over the page where it
// was, so nothing is laid out again while it moves. Only transform, opacity and a blur change, and the cost is capped:
// past a few hundred words each line goes as one, only the first few pictures blur and lift (with a few specks each,
// and no blur on a phone), the rest fading where they are; what is off screen just goes. With reduced motion it is a
// plain fade of the whole, run by the page itself (a stylesheet that turns animations off can't stop it).

const CAP = { phone: 120, wide: 220 }
/** How many pictures on screen blur and lift with specks, and in how many rows, how many across, their specks rise. */
const PICTURES = { phone: { count: 2, rows: 3, across: [0.2, 0.8] }, wide: { count: 4, rows: 4, across: [0.15, 0.5, 0.85] } }
const QUICK_MS = 320

type Look = { font: string; color: string; letterSpacing: string }
type Dot = { x: number; y: number; delay: number; dx: number; dy: number }
type Picture = { src: string; x: number; y: number; w: number; h: number; radius: string; delay: number; dots: Dot[]; plain: boolean }
/** A bullet as drawn beside its line (the material draws it with ::before), going as its line's first word does. */
type Marker = { x: number; y: number; w: number; h: number; radius: string; background: string; shadow: string; delay: number; dx: number; dy: number }
export type BlankPlan = { words: (Speck & { look: number })[]; looks: Look[]; pictures: Picture[]; markers: Marker[]; quick: boolean }

const onScreen = (r: { top: number; bottom: number }, height: number) => r.bottom > 0 && r.top < height

/** What of the material is on screen as "Blank it" is pressed, and how each piece goes. */
export function measureBlank(root: HTMLElement | null, quick: boolean): BlankPlan {
  const plan: BlankPlan = { words: [], looks: [], pictures: [], markers: [], quick }
  if (!root) return plan
  const height = window.innerHeight
  const phone = window.innerWidth <= 760
  const words: WordBox[] = []
  const texts: string[] = []
  const nodes: Text[] = []
  const lookOfText: number[] = []
  const lookOf = new Map<Element, number>()
  const range = document.createRange()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement
    const text = node.textContent ?? ''
    if (!el || !text.trim() || !onScreen(el.getBoundingClientRect(), height)) continue
    const at = texts.length
    let any = false
    for (const m of text.matchAll(/\S+/g)) {
      const start = m.index ?? 0
      range.setStart(node, start)
      range.setEnd(node, start + m[0].length)
      const r = range.getClientRects()[0]
      if (!r || !r.width || !onScreen(r, height)) continue
      words.push({ text: m[0], x: r.left, y: r.top, w: r.width, h: r.height, node: at, start, end: start + m[0].length })
      any = true
    }
    if (!any) continue
    texts.push(text)
    nodes.push(node as Text)
    let look = lookOf.get(el)
    if (look === undefined) {
      const cs = getComputedStyle(el)
      look = plan.looks.length
      plan.looks.push({ font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`, color: cs.color, letterSpacing: cs.letterSpacing })
      lookOf.set(el, look)
    }
    lookOfText.push(look)
  }
  const pictures: Omit<Picture, 'delay' | 'dots' | 'plain'>[] = []
  for (const img of root.querySelectorAll('img')) {
    const r = img.getBoundingClientRect()
    if (!r.width || !onScreen(r, height) || !img.complete) continue
    const own = getComputedStyle(img).borderRadius
    const radius = own !== '0px' ? own : img.parentElement ? getComputedStyle(img.parentElement).borderRadius : '0px'
    pictures.push({ src: img.currentSrc || img.src, x: r.left, y: r.top, w: r.width, h: r.height, radius })
  }
  // The stagger runs over what of the material is on screen, top to bottom.
  const boxes = [...words, ...pictures]
  const top = Math.max(0, Math.min(...boxes.map(b => b.y)))
  const span = Math.min(height, Math.max(...boxes.map(b => b.y + b.h))) - top
  plan.words = speckPlan(words, texts, { cap: phone ? CAP.phone : CAP.wide, top, height: span }).map(g => ({ ...g, look: lookOfText[g.node] }))
  const form = phone ? PICTURES.phone : PICTURES.wide
  plan.pictures = pictures.map((p, n) => {
    const rows = stripPlan(p, form.rows, span, top)
    // Past the first few, a picture only fades where it is.
    if (n >= form.count) return { ...p, delay: rows[0].delay, dots: [], plain: true }
    // Staggered across and down, so they rise as a scatter rather than a grid.
    const dots = rows.flatMap((row, i) => form.across.map((at, j) => ({
      x: p.x + p.w * (at + (((i * 7 + j * 3) % 5) - 2) * 0.03),
      y: p.y + (p.h * (i + 0.5 + (((i + j * 2) % 3) - 1) * 0.25)) / form.rows,
      delay: row.delay + ((i + j) % 3) * 40,
      dx: row.dx,
      dy: row.dy * 1.4,
    })))
    return { ...p, delay: rows[0].delay, dots, plain: false }
  })
  plan.markers = markersOf(root, height, nodes, plan.words)
  return plan
}

/** The bullets on screen, each going as the first piece of its own line does. */
function markersOf(root: HTMLElement, height: number, nodes: Text[], specks: Speck[]): Marker[] {
  const markers: Marker[] = []
  for (const el of root.querySelectorAll<HTMLElement>('.mt-bullet')) {
    const box = el.getBoundingClientRect()
    if (!onScreen(box, height)) continue
    const dot = getComputedStyle(el, '::before')
    const w = parseFloat(dot.width)
    const h = parseFloat(dot.height)
    if (dot.content === 'none' || dot.display === 'none' || !w || !h) continue
    const x = box.left + parseFloat(dot.left)
    const y = box.top + parseFloat(dot.top)
    if (!onScreen({ top: y, bottom: y + h }, height)) continue
    const node = nodes.findIndex(n => el.contains(n))
    const line = specks.filter(g => g.node === node).sort((a, b) => a.y - b.y || a.x - b.x)[0]
    if (!line) continue
    markers.push({ x, y, w, h, radius: dot.borderRadius, background: dot.backgroundColor, shadow: dot.boxShadow, delay: line.delay, dx: line.dx, dy: line.dy })
  }
  return markers
}

const vars = (delay: number, dx: number, dy: number) => ({ '--d': `${delay}ms`, '--dx': `${dx}px`, '--dy': `${dy}px` }) as CSSProperties

/** The material going, laid over the page; `onDone` when the last speck has gone. */
export function Blanking({ plan, onDone }: { plan: BlankPlan; onDone: () => void }) {
  const done = useRef(onDone)
  done.current = onDone
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (plan.quick) box.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: QUICK_MS - 20, easing: 'ease', fill: 'forwards' })
  }, [plan])
  useEffect(() => {
    const t = setTimeout(() => done.current(), plan.quick ? QUICK_MS : BLANK_MS)
    return () => clearTimeout(t)
  }, [plan])
  // A speck of light for each word; past a hundred or so, for every other one.
  const every = plan.words.length > 110 ? 2 : 1
  return (
    <div className="blk" ref={box} aria-hidden="true" data-quick={plan.quick || undefined}>
      {plan.pictures.map((p, i) => (
        <img
          key={`p${i}`}
          className="blk-pic"
          data-plain={p.plain || undefined}
          src={p.src}
          alt=""
          decoding="sync"
          draggable={false}
          style={{ left: p.x, top: p.y, width: p.w, height: p.h, borderRadius: p.radius, ...vars(p.delay, 0, -26) }}
        />
      ))}
      {plan.markers.map((m, i) => (
        <i
          key={`m${i}`}
          className="blk-mark"
          style={{ left: m.x, top: m.y, width: m.w, height: m.h, borderRadius: m.radius, background: m.background, boxShadow: m.shadow, ...vars(m.delay, m.dx, m.dy) }}
        />
      ))}
      {plan.words.map((g, i) => {
        const look = plan.looks[g.look]
        return (
          <span
            key={i}
            className="blk-word"
            style={{ left: g.x, top: g.y, height: g.h, font: look.font, lineHeight: `${g.h}px`, color: look.color, letterSpacing: look.letterSpacing, ...vars(g.delay, g.dx, g.dy) }}
          >
            {g.text}
          </span>
        )
      })}
      {plan.words.map((g, i) => (i % every ? null : (
        <i key={`d${i}`} className="blk-dot" style={{ left: g.x + g.w / 2, top: g.y + g.h / 2, ...vars(g.delay, g.dx, g.dy) }} />
      )))}
      {plan.pictures.map((p, i) => p.dots.map((d, j) => (
        <i key={`q${i}-${j}`} className="blk-dot" style={{ left: d.x, top: d.y, ...vars(d.delay, d.dx, d.dy) }} />
      )))}
    </div>
  )
}
