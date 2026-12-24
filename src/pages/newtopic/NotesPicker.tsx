// A topic from a note in Notes: the user's notes in Notes, the subject's first (those in a notebook Tidal links to it)
// and then the rest under "Other notes", then the sections of the one the user chooses, as for any note. Continuing
// keeps a copy of the note in the subject (the server reads it from Notes through Tidal), and the topic, or one for
// each heading, is made from that copy. A link from Notes' "Test me on this" opens here with its note chosen and its
// heading picked (`linked`).
import { useCallback, useEffect, useState } from 'react'
import { NotebookText } from 'lucide-react'
import { api, errorText } from '../../lib/api'
import { headingIn, notesFound, notesInOrder } from '../../lib/notes'
import { headingRanges, notePoints, sectionNames } from '../../lib/points'
import { eachHeading, noteName } from '../../lib/topic'
import type { NotesListItem, NotesNote, Subject } from '../../lib/types'
import type { NoteSource, Pick, PickEach } from './kinds'
import { SectionPicker } from './NotePicker'

// Past this many notes, a field to find one by its title or notebook.
const FIND_FROM = 12

export function NotesPicker({ subject, linked, onChanged, onPick, onEach }: {
  subject: Subject; linked: { note: NotesNote; heading: string | null } | null; onChanged: () => Promise<void> | void; onPick: Pick; onEach: PickEach
}) {
  const [note, setNote] = useState<NotesNote | null>(linked?.note ?? null)
  const [chosen, setChosen] = useState<string[] | null>(() => {
    const heading = linked ? headingIn(linked.note.blocks, linked.heading) : null
    return heading ? [heading] : null
  })
  const alsoShow = linked && note?.id === linked.note.id ? headingIn(linked.note.blocks, linked.heading) : null
  const [list, setList] = useState<NotesListItem[] | null>(null)
  const [listError, setListError] = useState('')
  const [opening, setOpening] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [copying, setCopying] = useState<'one' | 'each' | null>(null)
  const [find, setFind] = useState('')

  const load = useCallback(() => {
    setListError('')
    api.get<{ notes: NotesListItem[] }>('/api/notes').then(d => setList(d.notes)).catch(e => setListError(errorText(e)))
  }, [])
  // The list is read once it is first shown (a link's note opens without it).
  useEffect(() => {
    if (!note && !list && !listError) load()
  }, [note, list, listError, load])

  const open = async (id: string) => {
    setError('')
    setOpening(id)
    try {
      const d = await api.get<{ note: NotesNote }>(`/api/notes/${encodeURIComponent(id)}`)
      setNote(d.note)
      setChosen(null)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setOpening(null)
    }
  }

  // The copy is what the topics are made from, so their points are worked out from the copy's blocks.
  const go = async (as: 'one' | 'each') => {
    if (!note) return
    setCopying(as)
    setError('')
    try {
      const copy = await api.post<NoteSource>(`/api/notes/${encodeURIComponent(note.id)}/copy`, { subjectId: subject.id })
      await onChanged()
      const there = new Set(headingRanges(copy.content.blocks).map(r => r.key))
      const sections = chosen?.filter(key => there.has(key)) ?? null
      const kept = sections?.length ? sections : null
      if (as === 'each') {
        onEach({
          sourceId: copy.id, from: `${copy.title}, one topic per heading`,
          topics: eachHeading({ id: copy.id, title: copy.title, blocks: copy.content.blocks }, kept, alsoShow),
        })
      } else {
        onPick({
          name: noteName(copy.title, kept && sectionNames(kept)),
          from: kept ? `${copy.title}: ${sectionNames(kept).join(', ')}` : copy.title,
          sourceId: copy.id, selection: { note: copy.id, sections: kept }, points: notePoints(copy.title, copy.content.blocks, kept),
        })
      }
    } catch (e) {
      setError(errorText(e))
    } finally {
      setCopying(null)
    }
  }

  if (note) {
    return (
      <SectionPicker title={note.title} blocks={note.blocks} chosen={chosen} onChosen={setChosen}
        icon={<NotebookText size={18} aria-hidden="true" />} other="Other note" onOther={() => { setNote(null); setError('') }}
        alsoShow={alsoShow} copying={copying} error={error} onContinue={() => void go('one')} onEach={() => void go('each')} />
    )
  }
  if (!list) {
    return listError
      ? <div className="nt-elsewhere"><p role="alert">{listError}</p><div className="nt-go"><button type="button" className="pill-glass" onClick={load}>Try again</button></div></div>
      : <p className="nt-quiet">Opening your notes from Notes…</p>
  }
  if (!list.length) return <p className="nt-quiet">There are no notes in Notes yet. Write one there, then come back.</p>

  const found = notesFound(list, find)
  const { here, other } = notesInOrder(found, subject.id)
  const rows = (notes: NotesListItem[]) => (
    <ul className="nt-sources">
      {notes.map(n => (
        <li key={n.id} className="nt-source">
          <button type="button" className="nt-source-open" disabled={opening != null} onClick={() => void open(n.id)}>
            <NotebookText size={18} aria-hidden="true" /><span>{n.title}</span>
            <small>{opening === n.id ? 'Opening…' : n.notebook}</small>
          </button>
        </li>
      ))}
    </ul>
  )
  return (
    <div className="nt-notes">
      {list.length > FIND_FROM && (
        <>
          <label className="nt-label sr-only" htmlFor="nt-notes-find">Find a note</label>
          <input id="nt-notes-find" className="nt-field" type="search" placeholder="Find a note by its title or notebook" value={find}
            onChange={e => setFind(e.target.value)} />
        </>
      )}
      {here.length > 0 && <><h3 className="nt-list-title">Notes for {subject.code}</h3>{rows(here)}</>}
      {other.length > 0 && <><h3 className="nt-list-title">{here.length ? 'Other notes' : 'Your notes'}</h3>{rows(other)}</>}
      {!found.length && <p className="nt-quiet">No note matches that.</p>}
      {error && <p className="nt-error" role="alert">{error}</p>}
    </div>
  )
}
