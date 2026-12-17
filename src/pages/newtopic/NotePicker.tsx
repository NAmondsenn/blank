// A star from a note: the whole note or the sections picked.
import { useState } from 'react'
import { BookOpen, Check } from 'lucide-react'
import { api, errorText } from '../../lib/api'
import { headingRanges, notePoints } from '../../lib/points'
import { noteName, tooManyPoints } from '../../lib/topic'
import type { SourceListItem, Subject } from '../../lib/types'
import { Elsewhere } from './Elsewhere'
import type { Kind, NoteSource, Pick } from './kinds'

export function NotePicker({ subject, notes, onPick, onKind }: { subject: Subject; notes: SourceListItem[]; onPick: Pick; onKind: (k: Kind) => void }) {
  const [note, setNote] = useState<NoteSource | null>(null)
  const [chosen, setChosen] = useState<string[] | null>(null)
  const [error, setError] = useState('')

  const open = async (id: number) => {
    setError('')
    try {
      setNote(await api.get<NoteSource>(`/api/sources/${id}`))
      setChosen(null)
    } catch (e) {
      setError(errorText(e))
    }
  }

  if (!notes.length) return <Elsewhere line={`No notes in ${subject.code} yet.`} not="note" onKind={onKind} />
  if (!note) {
    return (
      <>
        <ul className="nt-sources">
          {notes.map(n => (
            <li key={n.id} className="nt-source">
              <button type="button" className="nt-source-open" onClick={() => void open(n.id)}>
                <BookOpen size={18} aria-hidden="true" /><span>{n.title}</span>
              </button>
            </li>
          ))}
        </ul>
        {error && <p className="nt-error" role="alert">{error}</p>}
      </>
    )
  }

  const sections = headingRanges(note.content.blocks).filter(r => r.level <= 2)
  const points = notePoints(note.title, note.content.blocks, chosen)
  const tooMany = tooManyPoints(points.length)
  const toggle = (text: string) => setChosen(c => {
    const now = c ?? []
    const next = now.includes(text) ? now.filter(x => x !== text) : [...now, text]
    return next.length ? next : null
  })
  return (
    <div className="nt-sections">
      <div className="nt-picked">
        <BookOpen size={18} aria-hidden="true" /><b>{note.title}</b>
        <button type="button" className="nt-change" onClick={() => setNote(null)}>Other note</button>
      </div>
      <button type="button" className="nt-check" aria-pressed={chosen == null} onClick={() => setChosen(null)}><span className="nt-box" aria-hidden="true"><Check size={14} /></span>The whole note</button>
      {sections.map(s => (
        <button key={s.index} type="button" className="nt-check" aria-pressed={!!chosen?.includes(s.text)} onClick={() => toggle(s.text)}>
          <span className="nt-box" aria-hidden="true"><Check size={14} /></span>{s.text}
        </button>
      ))}
      {tooMany && <p className="nt-quiet">{tooMany}</p>}
      <div className="nt-go">
        <button type="button" className="pill" disabled={!points.length || !!tooMany} onClick={() => onPick({
          name: noteName(note.title, chosen),
          from: chosen?.length ? `${note.title}: ${chosen.join(', ')}` : note.title,
          sourceId: note.id, selection: { note: note.id, headings: chosen }, points,
        })}>{points.length ? `Continue with ${points.length} ${points.length === 1 ? 'point' : 'points'}` : 'No points here yet'}</button>
      </div>
    </div>
  )
}
