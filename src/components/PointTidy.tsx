import { useState } from 'react'
import { Check, Merge, X } from 'lucide-react'
import { pointText } from '../lib/topic'
import type { Point } from '../lib/types'
import './tidy.css'

/** Tidying points: edit one, join it with the next, or remove it. Used here and by a new star before it is added. */
export function PointTidy({ points, onSave, onCancel, saveLabel = 'Save the points' }: {
  points: Point[]; onSave: (p: Point[]) => void; onCancel?: () => void; saveLabel?: string
}) {
  const [list, setList] = useState(points)
  const update = (i: number, text: string) => setList(l => l.map((p, j) => (j === i ? { ...p, text } : p)))
  const removeAt = (i: number) => setList(l => l.filter((_, j) => j !== i))
  const joinable = (i: number) => {
    const a = list[i]
    const b = list[i + 1]
    return !!b && a.kind === 'text' && b.kind === 'text'
  }
  const joinNext = (i: number) => setList(l => {
    const a = l[i]
    const b = l[i + 1]
    if (!b || a.kind === 'whole' || b.kind === 'whole') return l
    return [...l.slice(0, i), { ...a, text: `${a.text} ${b.text}` }, ...l.slice(i + 2)]
  })
  const kept = list.filter(p => p.kind === 'whole' || p.text.trim())
  return (
    <div className="tidy">
      <p className="tidy-say">Edit a point, join it with the one below, or remove it.</p>
      {list.map((p, i) => {
        const newHeading = i === 0 || list[i - 1].heading !== p.heading
        return (
          <div key={p.id}>
            {newHeading && <h3 className="tidy-heading">{p.heading}</h3>}
            <div className="tidy-row" data-kind={p.kind}>
              {p.kind === 'whole'
                ? <span className="tidy-whole">{pointText(p)}</span>
                : <textarea rows={2} value={p.text} aria-label={`Point ${i + 1}`} onChange={e => update(i, e.target.value)} />}
              <button type="button" className="topic-icon" aria-label={`Join point ${i + 1} with the next`} title="Join with the next point" disabled={!joinable(i)} onClick={() => joinNext(i)}>
                <Merge size={17} aria-hidden="true" />
              </button>
              <button type="button" className="topic-icon" aria-label={`Remove point ${i + 1}`} title="Remove" onClick={() => removeAt(i)}>
                <X size={17} aria-hidden="true" />
              </button>
            </div>
          </div>
        )
      })}
      <div className="tidy-go">
        <button type="button" className="pill" disabled={!kept.length} onClick={() => onSave(kept)}><Check size={18} aria-hidden="true" />{saveLabel}</button>
        {onCancel && <button type="button" className="pill-glass" onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  )
}
