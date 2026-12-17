import { useState } from 'react'
import { Check, Merge, X } from 'lucide-react'
import { canJoin, joinPoints, pointText } from '../lib/topic'
import type { Point } from '../lib/types'
import './tidy.css'

/** Tidying points: edit one, join it with the next under the same heading, or remove it. Used on a star's page, and by a
 * new star before it is added. */
export function PointTidy({ points, onSave, onCancel, saveLabel = 'Save the points' }: {
  points: Point[]; onSave: (p: Point[]) => void; onCancel?: () => void; saveLabel?: string
}) {
  const [list, setList] = useState<readonly Point[]>(points)
  const update = (i: number, text: string) => setList(l => l.map((p, j) => (j === i ? { ...p, text } : p)))
  const removeAt = (i: number) => setList(l => l.filter((_, j) => j !== i))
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
              <button type="button" className="tidy-icon" aria-label={`Join point ${i + 1} with the next`} title="Join with the next point" disabled={!canJoin(list, i)} onClick={() => setList(l => joinPoints(l, i))}>
                <Merge size={17} aria-hidden="true" />
              </button>
              <button type="button" className="tidy-icon" aria-label={`Remove point ${i + 1}`} title="Remove" onClick={() => removeAt(i)}>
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
