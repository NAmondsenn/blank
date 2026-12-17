// A topic from his notes (his look, 17 December): a note he writes here, on a simple page (a title, and one point per
// line, a line starting with "#" a heading), or one he wrote, picked; then the whole note or the sections he picks.
import { useMemo, useState } from 'react'
import { BookOpen, Check, NotebookPen } from 'lucide-react'
import { api, errorText } from '../../lib/api'
import { NOTE_TITLE, headingRanges, notePoints, writtenBlocks, writtenProblem } from '../../lib/points'
import { noteName, pointsText, tooManyPoints } from '../../lib/topic'
import type { SourceListItem, Subject } from '../../lib/types'
import type { NoteSource, Pick } from './kinds'

export function NotePicker({ subject, notes, onChanged, onPick }: {
  subject: Subject; notes: SourceListItem[]; onChanged: () => Promise<void> | void; onPick: Pick
}) {
  const [note, setNote] = useState<NoteSource | null>(null)
  // With no note in the subject yet, the page to write one is open at once.
  const [writing, setWriting] = useState(!notes.length)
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

  if (writing) {
    return (
      <NoteWriter subject={subject} onCancel={notes.length ? () => setWriting(false) : undefined} onSaved={async saved => {
        await onChanged()
        setNote(saved)
        setChosen(null)
        setWriting(false)
      }} />
    )
  }
  if (!note) {
    return (
      <>
        <ul className="nt-sources">
          <li className="nt-source">
            <button type="button" className="nt-source-open nt-new" onClick={() => setWriting(true)}>
              <NotebookPen size={18} aria-hidden="true" /><span>Write a new note</span>
            </button>
          </li>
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
        })}>{points.length ? `Continue with ${pointsText(points.length)}` : 'No points here yet'}</button>
      </div>
    </div>
  )
}

/** Writing a note: its title and a large page, one point per line. It is saved in Blank under the subject, then used like
 * any note. */
function NoteWriter({ subject, onCancel, onSaved }: { subject: Subject; onCancel?: () => void; onSaved: (note: NoteSource) => Promise<void> }) {
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const blocks = useMemo(() => writtenBlocks(text), [text])
  const problem = writtenProblem(title, blocks)
  const headings = blocks.filter(b => b.type === 'heading').length
  const points = blocks.length - headings

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await onSaved(await api.post<NoteSource>('/api/sources', { subjectId: subject.id, kind: 'note', title: title.trim(), content: { blocks } }))
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <div className="nt-write">
      <label className="nt-label" htmlFor="nt-note-title">Title</label>
      <input id="nt-note-title" className="nt-field" maxLength={NOTE_TITLE} placeholder="For example: Cross-site scripting" value={title}
        onChange={e => setTitle(e.target.value)} />
      <label className="nt-label" htmlFor="nt-note-text">Your note</label>
      <p className="nt-how" id="nt-note-how">
        One point per line. Start a line with <b>#</b> for a heading: it isn't tested, but a round with hints shows it.
      </p>
      <textarea id="nt-note-text" className="nt-field nt-note-text" aria-describedby="nt-note-how nt-note-count" rows={14} value={text}
        placeholder={'# Stored XSS\nThe script is saved on the server.\nIt runs for everyone who opens the page.'}
        onChange={e => setText(e.target.value)} />
      <p className="nt-quiet" id="nt-note-count">
        {points ? pointsText(points) : 'No points yet'}{headings ? ` under ${headings === 1 ? '1 heading' : `${headings} headings`}` : ''}.
        {text.trim() && problem ? ` ${problem}` : ''}
      </p>
      {error && <p className="nt-error" role="alert">{error}</p>}
      <div className="nt-go">
        <button type="button" className="pill" disabled={busy || !!problem} onClick={() => void save()}>{busy ? 'Saving the note…' : 'Save the note'}</button>
        {onCancel && <button type="button" className="pill-glass" onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  )
}
