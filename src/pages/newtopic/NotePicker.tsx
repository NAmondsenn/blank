// A topic from the user's notes: a note the user writes here, on a simple page (a title, and one point per line, a line
// starting with "#" a heading), or one the user wrote, picked; then the whole note or the sections the user picks, as
// one topic or one for each heading. A note written here can be edited (the same page, with its lines) and removed
// after asking; a note copied from Notes can be refreshed from Notes and removed, never edited here. What is being
// written is kept in this browser until it is saved or cancelled, so leaving the page loses none of it.
import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { BookOpen, Check, NotebookPen, NotebookText, Pencil, RefreshCw } from 'lucide-react'
import { api, errorText } from '../../lib/api'
import { keptNote, noteKey, readNote, store } from '../../lib/kept'
import {
  CANT_EDIT_NOTE, NOTE_TITLE, canEditWritten, headingsToPick, noteParts, notePoints, sectionNames, writtenBlocks, writtenProblem, writtenText,
} from '../../lib/points'
import { eachHeading, noteName, pointsText, tooManyPoints } from '../../lib/topic'
import type { Block, Point, SourceListItem, Subject } from '../../lib/types'
import type { NoteSource, Pick, PickEach } from './kinds'
import { SourceRow } from './SourceRow'

export function NotePicker({ account, subject, notes, onChanged, onPick, onEach }: {
  account: string; subject: Subject; notes: SourceListItem[]; onChanged: () => Promise<void> | void; onPick: Pick; onEach: PickEach
}) {
  const [note, setNote] = useState<NoteSource | null>(null)
  // With no note in the subject yet, or one left half written, the page to write one is open at once.
  const [writing, setWriting] = useState(() => !notes.length || readNote(store.get(noteKey(account, subject.id, null)), null) != null)
  const [editing, setEditing] = useState<NoteSource | null>(null)
  // A line said under one note's row: a refresh's outcome, or that its Edit found the writer can't keep it. Held here
  // by the note's id, as a refresh of a note in use gives the note a new id (the old one stays for its topics).
  const [said, setSaid] = useState<RowSaid | null>(null)
  const [chosen, setChosen] = useState<string[] | null>(null)
  const [error, setError] = useState('')

  const read = async (id: number, then: (n: NoteSource) => void) => {
    setError('')
    setSaid(null)
    try {
      then(await api.get<NoteSource>(`/api/sources/${id}`))
    } catch (e) {
      setError(errorText(e))
    }
  }
  const open = (id: number) => read(id, n => {
    setNote(n)
    setChosen(null)
  })

  if (editing) {
    return (
      <NoteWriter key={editing.id} account={account} subject={subject} editing={editing} onCancel={() => setEditing(null)} onSaved={async () => {
        await onChanged()
        setEditing(null)
      }} />
    )
  }
  if (writing) {
    return (
      <NoteWriter account={account} subject={subject} onCancel={notes.length ? () => setWriting(false) : undefined} onSaved={async saved => {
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
            <NoteRow key={n.id} item={n} onOpen={() => void open(n.id)} said={said?.id === n.id ? said : null} onSaid={setSaid} onChanged={onChanged}
              onEdit={() => void read(n.id, got => (canEditWritten(got.content.blocks) ? setEditing(got) : setSaid({ id: got.id, text: CANT_EDIT_NOTE })))} />
          ))}
        </ul>
        {error && <p className="nt-error" role="alert">{error}</p>}
      </>
    )
  }

  return (
    <SectionPicker title={note.title} blocks={note.content.blocks} chosen={chosen} onChosen={setChosen}
      icon={note.origin === 'notes' ? <NotebookText size={18} aria-hidden="true" /> : <BookOpen size={18} aria-hidden="true" />}
      other="Other note" onOther={() => setNote(null)}
      onContinue={points => onPick({
        name: noteName(note.title, chosen && sectionNames(chosen)),
        from: chosen?.length ? `${note.title}: ${sectionNames(chosen).join(', ')}` : note.title,
        sourceId: note.id, selection: { note: note.id, sections: chosen }, points,
      })}
      onEach={() => {
        // The names the subject has now, so what is a topic already is left out.
        void onChanged()
        onEach({
          sourceId: note.id, from: `${note.title}, one topic per heading`,
          topics: eachHeading({ id: note.id, title: note.title, blocks: note.content.blocks }, chosen),
        })
      }} />
  )
}

type RowSaid = { id: number; text: string; failed?: boolean }

/** A note in the subject's list: open it, edit it (written here) or refresh it from Notes (copied from there), or
 * remove it after asking. A refresh says how it went under the row (`said`, kept by the list). */
function NoteRow({ item, onOpen, onEdit, said, onSaid, onChanged }: {
  item: SourceListItem; onOpen: () => void; onEdit: () => void; said: RowSaid | null; onSaid: (s: RowSaid | null) => void
  onChanged: () => Promise<void> | void
}) {
  const fromNotes = item.origin === 'notes'
  const [busy, setBusy] = useState(false)
  const refreshNow = async () => {
    setBusy(true)
    onSaid(null)
    try {
      const r = await api.post<{ id: number }>(`/api/sources/${item.id}/refresh`)
      await onChanged()
      onSaid({ id: r.id, text: 'Refreshed from Notes.' })
    } catch (e) {
      onSaid({ id: item.id, text: errorText(e), failed: true })
    } finally { setBusy(false) }
  }
  const actions = fromNotes ? (
    <button type="button" className="nt-action" aria-label={`Refresh ${item.title} from Notes`} title="Refresh from Notes"
      disabled={busy} onClick={() => void refreshNow()}>
      <RefreshCw size={17} aria-hidden="true" className={busy ? 'nt-spin' : undefined} />
    </button>
  ) : (
    <button type="button" className="nt-action" aria-label={`Edit ${item.title}`} title="Edit" onClick={onEdit}>
      <Pencil size={17} aria-hidden="true" />
    </button>
  )
  // Keyed by what it says, so a second refresh's line is a new one and is read out again.
  const after = busy
    ? <p className="nt-row-said" role="status">Refreshing from Notes…</p>
    : said && <p key={said.text} className={said.failed ? 'nt-row-said nt-error' : 'nt-row-said'} role={said.failed ? 'alert' : 'status'}>{said.text}</p>
  return (
    <SourceRow item={item} detail={fromNotes ? 'From Notes' : 'Written here'} onOpen={onOpen} onRemoved={onChanged} actions={actions} after={after}
      icon={fromNotes ? <NotebookText size={18} aria-hidden="true" /> : <BookOpen size={18} aria-hidden="true" />}
      goes={fromNotes ? 'It stays in Notes, so you can copy it again.' : "It can't be brought back."} />
  )
}

/** A note's sections to pick from: the whole note, or the headings the user ticks (the first two levels the note uses, and
 * `alsoShow`, the heading a link named, whatever its level), each by its key. What is picked goes on as one topic, whose
 * points `onContinue` gets, or, when it makes more than one, as a topic for each heading (`onEach`). `copying`: which of the
 * two is waiting for the note to be copied. */
export function SectionPicker({ title, blocks, chosen, onChosen, icon, other, onOther, alsoShow = null, copying, error, onContinue, onEach }: {
  title: string; blocks: Block[]; chosen: string[] | null; onChosen: (c: string[] | null) => void; icon: ReactNode
  other: string; onOther: () => void; alsoShow?: string | null; copying?: 'one' | 'each' | null; error?: string
  onContinue: (points: Point[]) => void; onEach: () => void
}) {
  const sections = useMemo(() => headingsToPick(blocks, alsoShow), [blocks, alsoShow])
  const top = Math.min(...sections.map(s => s.level))
  const points = useMemo(() => notePoints(title, blocks, chosen), [title, blocks, chosen])
  const each = useMemo(() => noteParts(title, blocks, chosen, alsoShow).length, [title, blocks, chosen, alsoShow])
  const tooMany = tooManyPoints(points.length)
  const toggle = (key: string) => {
    const now = chosen ?? []
    const next = now.includes(key) ? now.filter(x => x !== key) : [...now, key]
    onChosen(next.length ? next : null)
  }
  return (
    <div className="nt-sections">
      <div className="nt-picked">
        {icon}<b>{title}</b>
        <button type="button" className="nt-change" onClick={onOther}>{other}</button>
      </div>
      <button type="button" className="nt-check" aria-pressed={chosen == null} onClick={() => onChosen(null)}><span className="nt-box" aria-hidden="true"><Check size={14} /></span>The whole note</button>
      {sections.map(s => (
        <button key={s.index} type="button" className="nt-check" data-under={s.level > top || undefined} aria-pressed={!!chosen?.includes(s.key)} onClick={() => toggle(s.key)}>
          <span className="nt-box" aria-hidden="true"><Check size={14} /></span>{s.text}
        </button>
      ))}
      {tooMany && <p className="nt-quiet">{tooMany}</p>}
      {error && <p className="nt-error" role="alert">{error}</p>}
      <div className="nt-go">
        <button type="button" className="pill" disabled={!points.length || !!tooMany || !!copying} onClick={() => onContinue(points)}>
          {copying === 'one' ? 'Copying the note…' : points.length ? `Continue with ${pointsText(points.length)}` : 'No points here yet'}
        </button>
        {each > 1 && (
          <button type="button" className="pill-glass" disabled={!!copying} onClick={onEach}>
            {copying === 'each' ? 'Copying the note…' : `Make ${each} topics, one per heading`}
          </button>
        )}
      </div>
    </div>
  )
}

/** Writing a note: its title and a large page, one point per line. It is saved in Blank under the subject, then used like
 * any note. Editing one opens the same page with its lines, and saves over it. */
function NoteWriter({ account, subject, editing, onCancel, onSaved }: {
  account: string; subject: Subject; editing?: NoteSource; onCancel?: () => void; onSaved: (note: NoteSource) => Promise<void>
}) {
  const key = noteKey(account, subject.id, editing?.id ?? null)
  const of = editing?.updated ?? null
  const [start] = useState(() => ({ title: editing?.title ?? '', text: editing ? writtenText(editing.content.blocks) : '' }))
  const [kept] = useState(() => readNote(store.get(key), of))
  const [title, setTitle] = useState(kept?.title ?? start.title)
  const [text, setText] = useState(kept?.text ?? start.text)
  useEffect(() => {
    if (title === start.title && text === start.text) store.remove(key)
    else store.set(key, keptNote({ title, text }, of))
  }, [key, of, start, title, text])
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
      const body = { title: title.trim(), content: { blocks } }
      const saved = editing
        ? await api.put<NoteSource>(`/api/sources/${editing.id}`, body)
        : await api.post<NoteSource>('/api/sources', { subjectId: subject.id, kind: 'note', ...body })
      store.remove(key)
      await onSaved(saved)
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <div className="nt-write">
      {editing && <p className="nt-how">Topics already made from this note keep it as it was.</p>}
      {kept && <p className="nt-how" role="status">This is how you left it. It isn't saved yet.</p>}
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
        <button type="button" className="pill" disabled={busy || !!problem} onClick={() => void save()}>
          {busy ? 'Saving the note…' : editing ? 'Save the changes' : 'Save the note'}
        </button>
        {onCancel && <button type="button" className="pill-glass" onClick={() => { store.remove(key); onCancel() }}>Cancel</button>}
      </div>
    </div>
  )
}
