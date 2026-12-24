import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { api, errorText } from '../lib/api'
import { notesLink } from '../lib/notes'
import { query } from '../lib/router'
import { readableColour } from '../lib/sky'
import { namesTaken, starName } from '../lib/topic'
import type { NotesNote, SourceListItem, Subject, SubjectTopic } from '../lib/types'
import { AddSubjectCard, AddSubjectForm } from './newtopic/AddSubject'
import { FactsPicker } from './newtopic/FactsPicker'
import { kindTitle, kindsFor } from './newtopic/kinds'
import type { Draft, Kind, Several } from './newtopic/kinds'
import { NameIt } from './newtopic/NameIt'
import { AddedThem, NameThem } from './newtopic/NameThem'
import { NotePicker } from './newtopic/NotePicker'
import { NotesPicker } from './newtopic/NotesPicker'
import { PdfPicker } from './newtopic/PdfPicker'
import { Step } from './newtopic/Step'
import './newtopic.css'

// A new topic (/new): its subject, what it recalls (the user's notes: one the user writes here or one the user wrote,
// whole or the sections the user picks; lecture slides from a PDF; or the subject's key facts), its points, and its
// name. "Add the topic" places its star and opens the sky on it, the new dust cloud picked with "Light it" ready. A
// note with headings can make a topic of each at once instead: the last step is then their names, and after adding them
// the next note is one press away. Plain words wherever the user chooses or fills something in: a subject, a topic. A
// subject Tidal removed takes no new topics, so it is never offered. PDFs can be removed here when no topic is made
// from them. A subject can be added in the first step: once added it is picked, as if the user had picked its card. A
// Tidal account may also make one from a note in Notes; Notes' "Test me on this" links here as
// /new?notes=<id>&heading=<text>, which opens on that note with that heading's section picked, in the subject Tidal
// links the note to (or the one the user picks when it has none).

/** Subjects in the order the server lists them (by code). */
const byCode = (a: Subject, b: Subject) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)

export function NewTopic({ path, account, sample }: { path: string; account: string; sample: boolean }) {
  const kinds = kindsFor(sample)
  // The note a link from Notes names, read once as the page opens; the sample has no notes from Notes.
  const [link] = useState(() => notesLink(path))
  const [linked, setLinked] = useState<{ note: NotesNote; heading: string | null } | null>(null)
  const [linkError, setLinkError] = useState('')
  const [subjects, setSubjects] = useState<Subject[] | null>(null)
  const [sources, setSources] = useState<SourceListItem[]>([])
  const [topics, setTopics] = useState<SubjectTopic[]>([])
  const [loadError, setLoadError] = useState('')
  const [subjectId, setSubjectId] = useState<number | null>(Number(query(path).get('subject')) || null)
  const [kind, setKind] = useState<Kind | null>(link && !sample ? 'notes' : null)
  const [draft, setDraft] = useState<Draft | Several | null>(null)
  // Which note this is, for going back to the list for another once a note's topics are added.
  const [round, setRound] = useState(0)
  const [moved, setMoved] = useState(false)
  // Choosing again after "Change", so a lone subject isn't picked for the user; adding: the add form is open.
  const [choosing, setChoosing] = useState(false)
  const [adding, setAdding] = useState(false)
  const addCardRef = useRef<HTMLButtonElement>(null)
  const backToCard = useRef(false)
  useEffect(() => {
    if (adding || !backToCard.current) return
    backToCard.current = false
    addCardRef.current?.focus()
  }, [adding])

  const reload = useCallback(() => {
    setLoadError('')
    return api.get<{ sources: SourceListItem[]; subjects: Subject[]; topics: SubjectTopic[] }>('/api/sources')
      .then(d => {
        setSources(d.sources)
        setTopics(d.topics)
        setSubjects(d.subjects)
      })
      .catch(e => setLoadError(errorText(e)))
  }, [])
  useEffect(() => { void reload() }, [reload])

  useEffect(() => {
    if (!link || sample) return
    let live = true
    api.get<{ note: NotesNote }>(`/api/notes/${encodeURIComponent(link.id)}`)
      .then(d => {
        if (!live) return
        setLinked({ note: d.note, heading: link.heading })
        if (d.note.subjectId != null) setSubjectId(id => id ?? d.note.subjectId)
      })
      .catch(e => { if (live) setLinkError(errorText(e)) })
    return () => { live = false }
  }, [link, sample])
  const linkWaits = !!link && !sample && !linked && !linkError

  // Only a subject still in Tidal takes a new topic; with just one, it is picked already (until the user asks to change it).
  const open = useMemo(() => (subjects ?? []).filter(s => !s.gone), [subjects])
  const subject = open.find(s => s.id === subjectId) ?? (open.length === 1 && subjectId == null && !choosing ? open[0] : null)
  const mine = subject ? sources.filter(s => s.subjectId === subject.id) : []
  const taken = useMemo(() => namesTaken(topics.filter(t => t.subjectId === subject?.id).map(t => t.name)), [topics, subject?.id])

  const step = (fn: () => void) => {
    setMoved(true)
    fn()
  }
  // A note a link named stays chosen whatever subject the user picks for it.
  const chooseSubject = (id: number | null) => step(() => {
    setSubjectId(id); setChoosing(id == null); setAdding(false); setKind(linked ? 'notes' : null); setDraft(null)
  })
  // A subject added (or given back by its name) shows among the cards and is picked.
  const added = (s: Subject) => {
    setSubjects(list => [...(list ?? []).filter(x => x.id !== s.id), s].sort(byCode))
    chooseSubject(s.id)
  }
  const cancelAdding = () => {
    backToCard.current = true
    setAdding(false)
  }
  const chooseKind = (k: Kind | null) => step(() => {
    setKind(k)
    setDraft(null)
    if (k !== 'notes') setLinked(null)
  })
  const pick = (d: Draft) => step(() => setDraft({ ...d, name: starName(d.name) }))
  const pickEach = (d: Several) => step(() => setDraft(d))
  const again = () => step(() => {
    setDraft(null)
    setLinked(null)
    setRound(n => n + 1)
  })

  let body: ReactNode
  if (!subjects || linkWaits) {
    body = loadError
      ? <div className="nt-alone"><p role="alert">{loadError}</p><button type="button" className="pill-glass" onClick={() => void reload()}>Try again</button></div>
      : <p className="nt-quiet">{linkWaits ? 'Opening the note from Notes…' : 'Opening your subjects…'}</p>
  } else if (!open.length) {
    body = (
      <div className="nt-alone">
        <h2>No subjects yet</h2>
        <p>Add your first subject, then its first topic.</p>
        <AddSubjectForm onAdded={added} />
      </div>
    )
  } else {
    body = (
      <>
        <Step n={1} title="Subject" done={!!subject} focus={moved}
          summary={subject && <SubjectName subject={subject} />}
          onChange={() => chooseSubject(null)}>
          <div className="nt-subjects">
            {open.map(s => (
              <button key={s.id} type="button" className="nt-subject" style={{ '--c': s.colour } as CSSProperties} onClick={() => chooseSubject(s.id)}>
                <i aria-hidden="true" />
                <b style={{ color: readableColour(s.colour) }}>{s.code}</b>
                {s.name && <span>{s.name}</span>}
              </button>
            ))}
            {!adding && <AddSubjectCard cardRef={addCardRef} onOpen={() => setAdding(true)} />}
          </div>
          {adding && <AddSubjectForm onAdded={added} onCancel={cancelAdding} />}
        </Step>

        {subject && (
          <Step n={2} title="Recall it from" done={!!kind} focus={moved} summary={kind && kindTitle(kind)} onChange={() => chooseKind(null)}>
            <div className="nt-kinds" data-count={kinds.length}>
              {kinds.map(k => (
                <button key={k.kind} type="button" className="nt-kind" onClick={() => chooseKind(k.kind)}>
                  <k.icon size={24} aria-hidden="true" />
                  <b>{k.title}</b>
                  <span>{k.line}</span>
                </button>
              ))}
            </div>
          </Step>
        )}

        {subject && kind && (
          <Step key={`${kind} ${round}`} n={3} title={kind === 'pdf' ? 'Pick the slides' : kind === 'note' ? 'Your note' : kind === 'notes' ? 'Your note from Notes' : 'Key facts'}
            done={!!draft} focus={moved} summary={draft?.from} onChange={() => step(() => setDraft(null))}>
            {kind === 'note' && <NotePicker account={account} subject={subject} notes={mine.filter(s => s.kind === 'note')} onChanged={reload} onPick={pick} onEach={pickEach} />}
            {kind === 'pdf' && <PdfPicker subject={subject} pdfs={mine.filter(s => s.kind === 'pdf')} onChanged={reload} onPick={pick} />}
            {kind === 'notes' && <NotesPicker subject={subject} linked={linked} onChanged={reload} onPick={pick} onEach={pickEach} />}
            {kind === 'keyfacts' && <FactsPicker subject={subject} kinds={kinds} onPick={pick} onKind={chooseKind} />}
          </Step>
        )}

        {subject && draft && !('topics' in draft) && (
          <Step n={4} title="Name it" done={false} focus={moved}>
            <NameIt subject={subject} draft={draft} onDraft={setDraft} />
          </Step>
        )}
        {subject && draft && 'topics' in draft && (draft.added ? (
          <Step key="added" n={4} title={`${draft.added === 1 ? '1 topic' : `${draft.added} topics`} added to ${subject.code}`} done={false} ticked focus={moved}>
            <AddedThem count={draft.added} subject={subject} onAgain={again} />
          </Step>
        ) : (
          <Step key="names" n={4} title="Name them" done={false} focus={moved}>
            <NameThem subject={subject} several={draft} taken={taken} onSeveral={setDraft} onChanged={reload} />
          </Step>
        ))}
      </>
    )
  }

  return (
    <main className="nt" style={subject ? ({ '--c': subject.colour } as CSSProperties) : undefined}>
      <header className="nt-head">
        <h1>New topic</h1>
        <p>Pick a subject and what to revise from. The topic then shows in your sky as a star, ready for its first test.</p>
        {link && sample && <p className="nt-quiet" role="status">Sign in with Tidal to use your notes from Notes.</p>}
        {/* A link whose note can't be opened says why; the user can still pick another note. */}
        {linkError && <p className="nt-error" role="alert">{linkError} You can pick another note instead.</p>}
      </header>
      {body}
    </main>
  )
}

function SubjectName({ subject }: { subject: Subject }) {
  return (
    <span className="nt-subject-name">
      <i aria-hidden="true" style={{ background: subject.colour }} />
      <b style={{ color: readableColour(subject.colour) }}>{subject.code}</b>
      {subject.name && <span>{subject.name}</span>}
    </span>
  )
}
