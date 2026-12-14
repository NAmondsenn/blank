import type { Block, KeyFact, Point, Source } from '../lib/types'
import { headingRanges } from '../lib/points'
import { SlideImage } from './SlideImage'

type Props = { source: Source | null; keyFacts: KeyFact[] | null; selection: any; points: Point[]; only?: Set<string> }

/** The material as it was written: the note, the slides, the template's answers or the key facts. */
export function Material({ source, keyFacts, selection, points, only }: Props) {
  const wanted = only ? points.filter(p => only.has(p.id)) : points
  if (source?.kind === 'note') return <NoteView blocks={source.content.blocks} headings={selection?.headings ?? null} only={only} />
  if (source?.kind === 'pdf') {
    const slides = [...new Set(wanted.map(p => p.slide!))]
    return (
      <div className="material slides">
        {slides.map(i => <SlideImage key={i} file={source.content.file} index={i} width={1100} className="slide-read" />)}
      </div>
    )
  }
  if (source?.kind === 'template') {
    const groups = group(wanted)
    return (
      <div className="material doc">
        {groups.map(([heading, ps]) => (
          <section key={heading}>
            <h3>{heading}</h3>
            {ps.map(p => <p key={p.id}>{p.text}</p>)}
          </section>
        ))}
      </div>
    )
  }
  if (keyFacts) {
    return (
      <div className="material doc facts">
        {wanted.map(p => (
          <div key={p.id} className="fact">
            <span className="fact-where">{p.heading}</span>
            {p.image ? <img src={p.image} alt={p.text} /> : <p>{p.text}</p>}
          </div>
        ))}
      </div>
    )
  }
  return null
}

function NoteView({ blocks, headings, only }: { blocks: Block[]; headings: string[] | null; only?: Set<string> }) {
  const ranges = headingRanges(blocks)
  const inSelection = (i: number) => !headings || ranges.some(r => headings.includes(r.text) && i >= r.index && i < r.end)
  const shown = (i: number) => !only || [...only].some(id => id === `b${i}` || id.startsWith(`b${i}s`))
  const headingShown = (i: number) => {
    if (!only) return true
    const r = ranges.find(x => x.index === i)
    if (!r) return false
    for (let j = r.index + 1; j < r.end; j++) if (shown(j)) return true
    return false
  }
  return (
    <div className="material doc">
      {blocks.map((b, i) => {
        if (!inSelection(i)) return null
        if (b.type === 'heading') return headingShown(i) ? (b.level <= 2 ? <h3 key={i}>{b.text}</h3> : <h4 key={i}>{b.text}</h4>) : null
        if (!shown(i)) return null
        if (b.type === 'para') return <p key={i}>{b.text}</p>
        if (b.type === 'bullet') return <div key={i} className="bullet" style={{ marginLeft: b.depth * 22 }}>{b.text}</div>
        return (
          <figure key={i}>
            <img src={b.src} alt={b.caption || ''} />
            {b.caption && <figcaption>{b.caption}</figcaption>}
          </figure>
        )
      })}
    </div>
  )
}

export function group(points: Point[]) {
  const out: [string, Point[]][] = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (last && last[0] === p.heading) last[1].push(p)
    else out.push([p.heading, [p]])
  }
  return out
}
