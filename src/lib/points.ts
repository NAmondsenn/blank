import type { Block, KeyFact, Point, Slide } from './types'

// Every source is split into points: the things ticked in review. Headings and slide titles are not points; they come
// back as hints.

export function sentences(text: string) {
  return text.split(/(?<=[.!?])\s+(?=[A-Z0-9'"(])/).map(s => s.trim()).filter(Boolean)
}

/** Block index ranges under each chosen heading (a heading owns everything up to the next heading at its level or above). */
export function headingRanges(blocks: Block[]) {
  const out: { index: number; text: string; level: number; end: number }[] = []
  blocks.forEach((b, i) => {
    if (b.type !== 'heading') return
    let end = blocks.findIndex((x, j) => j > i && x.type === 'heading' && x.level <= b.level)
    if (end < 0) end = blocks.length
    out.push({ index: i, text: b.text, level: b.level, end })
  })
  return out
}

export function notePoints(title: string, blocks: Block[], headings: string[] | null): Point[] {
  const ranges = headingRanges(blocks)
  const keep = (i: number) => !headings || ranges.some(r => headings.includes(r.text) && i > r.index && i < r.end)
  const points: Point[] = []
  let heading = title
  blocks.forEach((b, i) => {
    if (b.type === 'heading') { heading = b.text; return }
    if (!keep(i)) return
    if (b.type === 'image') { points.push({ id: `b${i}`, kind: 'whole', heading, text: b.caption || 'Picture', image: b.src }); return }
    const parts = b.type === 'para' ? sentences(b.text) : [b.text]
    parts.forEach((t, j) => points.push({ id: parts.length > 1 ? `b${i}s${j}` : `b${i}`, kind: 'text', heading, text: t }))
  })
  return points
}

export function templatePoints(prompts: { prompt: string; answer: string }[]): Point[] {
  const points: Point[] = []
  prompts.forEach((p, i) => {
    const lines = p.answer.split(/\n+/).flatMap(l => sentences(l.replace(/^\s*[-•*]\s*/, '')))
    lines.forEach((t, j) => points.push({ id: `p${i}s${j}`, kind: 'text', heading: p.prompt, text: t }))
  })
  return points
}

export function slidePoints(slides: Slide[], chosen: number[]): Point[] {
  const points: Point[] = []
  for (const i of chosen) {
    const s = slides[i]
    if (!s) continue
    const heading = s.title || `Slide ${i + 1}`
    if (s.whole || !s.lines.length) points.push({ id: `s${i}`, kind: 'whole', heading, text: s.title || `Slide ${i + 1}`, slide: i })
    else s.lines.forEach((t, j) => points.push({ id: `s${i}l${j}`, kind: 'text', heading, text: t, slide: i }))
  }
  return points
}

export function factPoints(facts: KeyFact[]): Point[] {
  return facts.map((f, i) => ({
    id: `k${i}`,
    kind: f.image ? 'whole' : 'text',
    heading: f.heading,
    text: f.text || 'Picture',
    ...(f.image ? { image: f.image } : {}),
  }))
}

/** The headings in the order they first appear: the hints for a round. */
export function hintsFor(points: Point[]) {
  const seen: string[] = []
  for (const p of points) if (!seen.includes(p.heading)) seen.push(p.heading)
  return seen
}

let counter = 0
export const freshId = () => `e${Date.now().toString(36)}${(counter++).toString(36)}`
