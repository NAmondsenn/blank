import { memo } from 'react'
import type { Ref } from 'react'
import type { Block, KeyFact, Point, Source } from '../lib/types'
import { headingRanges } from '../lib/points'
import { SlideImage } from './SlideImage'

type Props = { source: Source | null; keyFacts: KeyFact[] | null; selection: any; points: Point[]; only?: Set<string>; ref?: Ref<HTMLDivElement> }

/** The material as it was written: the note, the slides, the template's answers or the key facts, as a sitting reads it
 * (styled in pages/sitting.css). `only` keeps to those points (a round on the missed ones); `ref` is its outer box, which
 * the blank measures. It draws again only when what it is given changes (a sitting's clock ticks every second). */
export const Material = memo(function Material({ source, keyFacts, selection, points, only, ref }: Props) {
  const wanted = only ? points.filter(p => only.has(p.id)) : points
  if (source?.kind === 'note') return <NoteView blocks={source.content.blocks} headings={selection?.headings ?? null} only={only} ref={ref} />
  if (source?.kind === 'pdf') {
    const slides = [...new Set(wanted.map(p => p.slide!))]
    return (
      <div className="mt mt-slides" ref={ref}>
        {slides.map(i => <SlideImage key={i} file={source.content.file} index={i} width={1100} />)}
      </div>
    )
  }
  if (source?.kind === 'template') {
    return (
      <div className="mt mt-doc" ref={ref}>
        {group(wanted).map(([heading, ps]) => (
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
      <div className="mt mt-doc mt-facts" ref={ref}>
        {wanted.map(p => (
          <div key={p.id} className="mt-fact">
            <span className="mt-where">{p.heading}</span>
            {p.image ? <img src={p.image} alt={p.text} /> : <p>{p.text}</p>}
          </div>
        ))}
      </div>
    )
  }
  return null
})

function NoteView({ blocks, headings, only, ref }: { blocks: Block[]; headings: string[] | null; only?: Set<string>; ref?: Ref<HTMLDivElement> }) {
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
    <div className="mt mt-doc" ref={ref}>
      {blocks.map((b, i) => {
        if (!inSelection(i)) return null
        if (b.type === 'heading') return headingShown(i) ? (b.level <= 2 ? <h3 key={i}>{b.text}</h3> : <h4 key={i}>{b.text}</h4>) : null
        if (!shown(i)) return null
        if (b.type === 'para') return <p key={i}>{b.text}</p>
        if (b.type === 'bullet') return <div key={i} className="mt-bullet" style={{ marginLeft: b.depth * 22 }}>{b.text}</div>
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
