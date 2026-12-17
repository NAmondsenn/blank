import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { api, errorText } from '../lib/api'
import { query } from '../lib/router'
import { NO_SUBJECTS, readableColour } from '../lib/sky'
import { starName } from '../lib/topic'
import type { SourceListItem, Subject } from '../lib/types'
import { FactsPicker } from './newtopic/FactsPicker'
import { KINDS, kindTitle } from './newtopic/kinds'
import type { Draft, Kind } from './newtopic/kinds'
import { NameIt } from './newtopic/NameIt'
import { NotePicker } from './newtopic/NotePicker'
import { PdfPicker } from './newtopic/PdfPicker'
import { Step } from './newtopic/Step'
import { TemplatePicker } from './newtopic/TemplatePicker'
import './newtopic.css'

// A new star (/new): its constellation, what it recalls (a note or its sections, lecture slides from a PDF, a template of
// prompts, or the subject's key facts), its points, and its name. "Add the star" places it and opens the sky on it, the
// new dust cloud picked with "Light it" ready. A subject Tidal removed takes no new stars (ruling R17), so it is never
// offered. PDFs and templates can be removed here when no star is made from them (ruling R16).

export function NewTopic({ path, tidalUrl }: { path: string; tidalUrl: string }) {
  const [subjects, setSubjects] = useState<Subject[] | null>(null)
  const [sources, setSources] = useState<SourceListItem[]>([])
  const [loadError, setLoadError] = useState('')
  const [subjectId, setSubjectId] = useState<number | null>(Number(query(path).get('subject')) || null)
  const [kind, setKind] = useState<Kind | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [moved, setMoved] = useState(false)

  const reload = useCallback(() => {
    setLoadError('')
    return api.get<{ sources: SourceListItem[]; subjects: Subject[] }>('/api/sources')
      .then(d => {
        setSources(d.sources)
        setSubjects(d.subjects)
      })
      .catch(e => setLoadError(errorText(e)))
  }, [])
  useEffect(() => { void reload() }, [reload])

  // Only a subject still in Tidal takes a new star; with just one, it is picked already.
  const open = useMemo(() => (subjects ?? []).filter(s => !s.gone), [subjects])
  const subject = open.find(s => s.id === subjectId) ?? (open.length === 1 && subjectId == null ? open[0] : null)
  const mine = subject ? sources.filter(s => s.subjectId === subject.id) : []

  const step = (fn: () => void) => {
    setMoved(true)
    fn()
  }
  const chooseSubject = (id: number | null) => step(() => { setSubjectId(id); setKind(null); setDraft(null) })
  const chooseKind = (k: Kind | null) => step(() => { setKind(k); setDraft(null) })
  const pick = (d: Draft) => step(() => setDraft({ ...d, name: starName(d.name) }))

  let body: ReactNode
  if (!subjects) {
    body = loadError
      ? <div className="nt-alone"><p role="alert">{loadError}</p><button type="button" className="pill-glass" onClick={() => void reload()}>Try again</button></div>
      : <p className="nt-quiet">Opening your subjects…</p>
  } else if (!open.length) {
    body = (
      <div className="nt-alone">
        <h2>No constellations yet</h2>
        <p>{NO_SUBJECTS} Then come back to add its first star.</p>
        {tidalUrl && <a className="pill" href={tidalUrl}>Open Tidal</a>}
      </div>
    )
  } else {
    body = (
      <>
        <Step n={1} title="Its constellation" done={!!subject} focus={moved}
          summary={subject && <SubjectName subject={subject} />}
          onChange={open.length > 1 ? () => chooseSubject(null) : undefined}>
          <div className="nt-subjects">
            {open.map(s => (
              <button key={s.id} type="button" className="nt-subject" style={{ '--c': s.colour } as CSSProperties} onClick={() => chooseSubject(s.id)}>
                <i aria-hidden="true" />
                <b style={{ color: readableColour(s.colour) }}>{s.code}</b>
                {s.name && <span>{s.name}</span>}
              </button>
            ))}
          </div>
        </Step>

        {subject && (
          <Step n={2} title="Recall it from" done={!!kind} focus={moved} summary={kind && kindTitle(kind)} onChange={() => chooseKind(null)}>
            <div className="nt-kinds">
              {KINDS.map(k => (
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
          <Step key={kind} n={3} title={kind === 'pdf' ? 'Pick the slides' : kind === 'note' ? 'Pick the note' : kind === 'template' ? 'Your template' : 'Key facts'}
            done={!!draft} focus={moved} summary={draft?.from} onChange={() => step(() => setDraft(null))}>
            {kind === 'note' && <NotePicker subject={subject} notes={mine.filter(s => s.kind === 'note')} onPick={pick} onKind={chooseKind} />}
            {kind === 'pdf' && <PdfPicker subject={subject} pdfs={mine.filter(s => s.kind === 'pdf')} onChanged={reload} onPick={pick} />}
            {kind === 'template' && <TemplatePicker subject={subject} templates={mine.filter(s => s.kind === 'template')} onChanged={reload} onPick={pick} />}
            {kind === 'keyfacts' && <FactsPicker subject={subject} onPick={pick} onKind={chooseKind} />}
          </Step>
        )}

        {subject && draft && (
          <Step n={4} title="Name it" done={false} focus={moved}>
            <NameIt subject={subject} draft={draft} onDraft={setDraft} />
          </Step>
        )}
      </>
    )
  }

  return (
    <main className="nt" style={subject ? ({ '--c': subject.colour } as CSSProperties) : undefined}>
      <header className="nt-head">
        <h1>A new star</h1>
        <p>Every topic is a star. Pick what it recalls and it takes its place in its constellation, waiting to be lit.</p>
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
