import { useEffect, useLayoutEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import { BLANK_MS, speckPlan, stripPlan } from '../../lib/sitting'
import type { Speck, WordBox } from '../../lib/sitting'

// Step 2, the blank: "Blank it" and the material goes the Stars way. Every word on screen loses focus and drifts up,
// a speck of light lifting off it, the top of the screen first, all gone in about 1.4 seconds; a picture or a slide
// blurs and lifts as one while specks rise off it, top first. The material itself is gone at once: what drifts is a copy of what was on screen, measured as "Blank it" is
// pressed and laid over the page where it was, so nothing is laid out again while it moves. Only transform, opacity and
// a blur change. Past a few hundred words each line goes as one; what is off screen just goes. With reduced motion it
// is a plain fade of the whole, run by the page itself (a stylesheet that turns animations off can't stop it).

const CAP = { phone: 120, wide: 220 }
/** A picture's specks rise in rows, top first, this many across each. */
const ROWS = 5
const ACROSS = [0.1, 0.3, 0.5, 0.7, 0.9]
const QUICK_MS = 320

type Look = { font: string; color: string; letterSpacing: string }
type Dot = { x: number; y: number; delay: number; dx: number; dy: number }
type Picture = { src: string; x: number; y: number; w: number; h: number; radius: string; delay: number; dots: Dot[] }
export type BlankPlan = { words: (Speck & { look: number })[]; looks: Look[]; pictures: Picture[]; quick: boolean }

const onScreen = (r: { top: number; bottom: number }, height: number) => r.bottom > 0 && r.top < height

/** What of the material is on screen as "Blank it" is pressed, and how each piece goes. */
export function measureBlank(root: HTMLElement | null, quick: boolean): BlankPlan {
  const plan: BlankPlan = { words: [], looks: [], pictures: [], quick }
  if (!root) return plan
  const height = window.innerHeight
  const words: WordBox[] = []
  const texts: string[] = []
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
    let look = lookOf.get(el)
    if (look === undefined) {
      const cs = getComputedStyle(el)
      look = plan.looks.length
      plan.looks.push({ font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`, color: cs.color, letterSpacing: cs.letterSpacing })
      lookOf.set(el, look)
    }
    lookOfText.push(look)
  }
  const pictures: Omit<Picture, 'delay' | 'dots'>[] = []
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
  const cap = window.innerWidth <= 760 ? CAP.phone : CAP.wide
  plan.words = speckPlan(words, texts, { cap, top, height: span }).map(g => ({ ...g, look: lookOfText[g.node] }))
  plan.pictures = pictures.map(p => {
    const rows = stripPlan(p, ROWS, span, top)
    // Staggered across and down, so they rise as a scatter rather than a grid.
    const dots = rows.flatMap((row, i) => ACROSS.map((at, j) => ({
      x: p.x + p.w * (at + (((i * 7 + j * 3) % 5) - 2) * 0.03),
      y: p.y + (p.h * (i + 0.5 + (((i + j * 2) % 3) - 1) * 0.25)) / ROWS,
      delay: row.delay + ((i + j) % 3) * 40,
      dx: row.dx,
      dy: row.dy * 1.4,
    })))
    return { ...p, delay: rows[0].delay, dots }
  })
  return plan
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
          src={p.src}
          alt=""
          decoding="sync"
          draggable={false}
          style={{ left: p.x, top: p.y, width: p.w, height: p.h, borderRadius: p.radius, ...vars(p.delay, 0, -26) }}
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
