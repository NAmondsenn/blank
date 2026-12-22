import { memo } from 'react'
import type { Ref } from 'react'
import type { Block, KeyFact, Point, Source } from '../lib/types'
import { headingRanges, sentences } from '../lib/points'
import { SlideImage } from './SlideImage'

type Props = { source: Source | null; keyFacts: KeyFact[] | null; selection: any; points: Point[]; only?: Set<string>; ref?: Ref<HTMLDivElement> }

/** The material as it was written: the note, the slides, the template's answers or the key facts, as a sitting reads it
 * (styled in pages/sitting.css). `only` keeps to those points (a round on the missed ones); `ref` is its outer box, which
 * the blank measures. It draws again only when what it is given changes (a sitting's clock ticks every second). */
export const Material = memo(function Material({ source, keyFacts, selection, points, only, ref }: Props) {
  const wanted = only ? points.filter(p => only.has(p.id)) : points
  if (source?.kind === 'note') return <NoteView blocks={source.content.blocks} selection={selection} only={only ? wanted : undefined} ref={ref} />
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

/** The sections a topic was made from: by their keys, or by their words in one made before sections had keys. */
type Selection = { sections?: string[] | null; headings?: string[] | null } | null

/** `only`: the points to keep to. A block is shown when one of them came from it, by its id, or by its words when tidying
 * has joined it to another. */
function NoteView({ blocks, selection, only, ref }: { blocks: Block[]; selection: Selection; only?: Point[]; ref?: Ref<HTMLDivElement> }) {
  const ranges = headingRanges(blocks)
  const picked = selection?.sections ? ranges.filter(r => selection.sections!.includes(r.key)) : selection?.headings ? ranges.filter(r => selection.headings!.includes(r.text)) : null
  const inSelection = (i: number) => !picked || picked.some(r => i >= r.index && i < r.end)
  const said = (b: Block) => (b.type === 'para' ? sentences(b.text) : b.type === 'bullet' ? [b.text] : [])
  const shown = (i: number) => !only || only.some(p => p.id === `b${i}` || p.id.startsWith(`b${i}s`)) || said(blocks[i]).some(t => only.some(p => p.text.includes(t)))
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
