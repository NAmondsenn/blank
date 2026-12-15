import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, DragEvent, ReactNode } from 'react'
import { BookOpen, Check, FileUp, KeyRound, LayoutList, Plus, Presentation, Sparkles, Trash2, X } from 'lucide-react'
import { api, errorText } from '../lib/api'
import { navigate, query } from '../lib/router'
import { readSlides } from '../lib/pdf'
import { factPoints, headingRanges, notePoints, slidePoints, templatePoints } from '../lib/points'
import { NO_SUBJECTS, readableColour } from '../lib/sky'
import { NAME_MAX, noteName, slidesName, starName, uploadErrorText } from '../lib/topic'
import type { KeyFact, Point, Source, SourceListItem, Subject, TopicFull } from '../lib/types'
import { SlideImage } from '../components/SlideImage'
import { PointTidy } from './Topic'
import './newtopic.css'

// A new star (/new): its constellation, what it recalls (a note or its sections, lecture slides from a PDF, a template of
// prompts, or the subject's key facts), its points, and its name. "Add the star" places it and opens the sky on it, the
// new dust cloud picked with "Light it" ready. A subject Tidal removed takes no new stars (ruling R17), so it is never
// offered. PDFs and templates can be removed here when no star is made from them (ruling R16).

type Kind = 'note' | 'pdf' | 'template' | 'keyfacts'
type Draft = { name: string; sourceId: number | null; selection: unknown; points: Point[]; from: string }
type Pick = (d: Draft) => void
type PdfSource = Extract<Source, { kind: 'pdf' }>
type NoteSource = Extract<Source, { kind: 'note' }>
type TemplateSource = Extract<Source, { kind: 'template' }>

const KINDS: { kind: Kind; title: string; line: string; icon: typeof BookOpen }[] = [
  { kind: 'note', title: 'A note', line: 'The whole note, or the sections you pick.', icon: BookOpen },
  { kind: 'pdf', title: 'Lecture slides', line: 'Upload a PDF and pick the slides.', icon: Presentation },
  { kind: 'template', title: 'A template', line: 'Your own prompts and answers.', icon: LayoutList },
  { kind: 'keyfacts', title: 'Key facts', line: 'Every fact you marked in this subject.', icon: KeyRound },
]
const kindTitle = (kind: Kind) => KINDS.find(k => k.kind === kind)!.title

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

/** A step of the four: open while it is the one to do, then a line saying what was chosen and a way to change it. Its
 * heading takes keyboard focus as it opens after a choice, so the next step is where a keyboard and a reader are. */
function Step({ n, title, done, summary, onChange, focus, children }: {
  n: number; title: string; done: boolean; summary?: ReactNode; onChange?: () => void; focus: boolean; children: ReactNode
}) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focus && !done) headingRef.current?.focus()
  }, [focus, done])
  return (
    <section className="nt-step" data-done={done || undefined} aria-labelledby={`nt-step-${n}`}>
      <header className="nt-step-head">
        <span className="nt-step-n" aria-hidden="true">{done ? <Check size={15} /> : n}</span>
        <h2 id={`nt-step-${n}`} ref={headingRef} tabIndex={-1}>{title}</h2>
        {done && summary && <span className="nt-step-summary">{summary}</span>}
        {done && onChange && <button type="button" className="nt-change" onClick={onChange}>Change<span className="sr-only"> {title.toLowerCase()}</span></button>}
      </header>
      {/* Kept while done, only hidden, so changing a step comes back to it as it was left (the PDF open, its slides picked). */}
      <div className="nt-step-body" hidden={done}>{children}</div>
    </section>
  )
}

// ---------- a note ----------

function NotePicker({ subject, notes, onPick, onKind }: { subject: Subject; notes: SourceListItem[]; onPick: Pick; onKind: (k: Kind) => void }) {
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
      <div className="nt-go">
        <button type="button" className="pill" disabled={!points.length} onClick={() => onPick({
          name: noteName(note.title, chosen),
          from: chosen?.length ? `${note.title}: ${chosen.join(', ')}` : note.title,
          sourceId: note.id, selection: { note: note.id, headings: chosen }, points,
        })}>{points.length ? `Continue with ${points.length} ${points.length === 1 ? 'point' : 'points'}` : 'No points here yet'}</button>
      </div>
    </div>
  )
}

/** Nothing of this kind in the subject yet: say so, and offer the other ways in. */
function Elsewhere({ line, not, onKind }: { line: string; not: Kind; onKind: (k: Kind) => void }) {
  return (
    <div className="nt-elsewhere">
      <p>{line} Try another way in.</p>
      <div className="nt-go">
        {KINDS.filter(k => k.kind !== not).map(k => (
          <button key={k.kind} type="button" className="pill-glass" onClick={() => onKind(k.kind)}>{k.title}</button>
        ))}
      </div>
    </div>
  )
}

// ---------- lecture slides ----------

function PdfPicker({ subject, pdfs, onChanged, onPick }: { subject: Subject; pdfs: SourceListItem[]; onChanged: () => void; onPick: Pick }) {
  const [pdf, setPdf] = useState<PdfSource | null>(null)
  const [chosen, setChosen] = useState<number[]>([])
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [over, setOver] = useState(false)
  const lastClick = useRef<number | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const open = async (id: number) => {
    setError('')
    try {
      setPdf(await api.get<PdfSource>(`/api/sources/${id}`))
      setChosen([])
      lastClick.current = null
    } catch (e) {
      setError(errorText(e))
    }
  }

  const upload = async (file: File) => {
    setError('')
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      setError("That isn't a PDF. Choose the slides as a PDF.")
      return
    }
    try {
      setProgress('Reading the slides…')
      const slides = await readSlides(file, (d, t) => setProgress(`Reading slide ${d} of ${t}…`))
      if (!slides.length) {
        setError('That PDF has no slides in it.')
        return
      }
      setProgress('Uploading…')
      const { file: name } = await api.upload<{ file: string }>('/api/uploads?kind=pdf', file, 'application/pdf')
      const title = starName(file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ')) || 'Slides'
      const src = await api.post<PdfSource>('/api/sources', { subjectId: subject.id, kind: 'pdf', title, content: { file: name, slides } })
      onChanged()
      setPdf(src)
      setChosen([])
      lastClick.current = null
    } catch (e) {
      setError(uploadErrorText(e))
    } finally {
      setProgress(null)
    }
  }

  const drop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    const f = e.dataTransfer.files[0]
    if (f && !progress) void upload(f)
  }

  const click = (i: number, shift: boolean) => {
    const from = lastClick.current
    setChosen(c => {
      if (shift && from != null) {
        const [a, b] = [Math.min(from, i), Math.max(from, i)]
        const range = Array.from({ length: b - a + 1 }, (_, k) => a + k)
        return [...new Set([...c, ...range])].sort((x, y) => x - y)
      }
      return c.includes(i) ? c.filter(x => x !== i) : [...c, i].sort((x, y) => x - y)
    })
    lastClick.current = i
  }

  const points = useMemo(() => (pdf ? slidePoints(pdf.content.slides, chosen) : []), [pdf, chosen])

  if (!pdf) {
    return (
      <div className="nt-pdfs">
        <button type="button" className="nt-drop" data-over={over || undefined} disabled={!!progress}
          onClick={() => input.current?.click()}
          onDragOver={e => { e.preventDefault(); setOver(true) }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}>
          <FileUp size={28} aria-hidden="true" />
          <b aria-live="polite">{progress ?? 'Upload a PDF'}</b>
          {!progress && <span>Drop it here or choose one. Lecture slides work best.</span>}
        </button>
        <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = '' }} />
        {error && <p className="nt-error" role="alert">{error}</p>}
        {pdfs.length > 0 && (
          <>
            <h3 className="nt-list-title">Slides in {subject.code}</h3>
            <ul className="nt-sources">
              {pdfs.map(p => (
                <SourceRow key={p.id} item={p} icon={<Presentation size={18} aria-hidden="true" />}
                  detail={`${p.meta.slides ?? 0} ${p.meta.slides === 1 ? 'slide' : 'slides'}`}
                  goes="The PDF goes with it." onOpen={() => void open(p.id)} onRemoved={onChanged} />
              ))}
            </ul>
          </>
        )}
      </div>
    )
  }

  const slides = pdf.content.slides
  const all = chosen.length === slides.length
  return (
    <div className="nt-slides">
      <div className="nt-picked">
        <Presentation size={18} aria-hidden="true" /><b>{pdf.title}</b>
        <button type="button" className="nt-change" onClick={() => setPdf(null)}>Other PDF</button>
      </div>
      <div className="nt-slides-bar">
        <span className="nt-hint-mouse">Click a slide to pick it. Shift-click picks a run of them.</span>
        <span className="nt-hint-touch">Tap a slide to pick it. Tap it again to put it back.</span>
        <button type="button" className="nt-change" onClick={() => setChosen(all ? [] : slides.map((_, i) => i))}>{all ? 'Pick none' : 'Pick all'}</button>
      </div>
      <div className="nt-grid">
        {slides.map((s, i) => (
          <button key={i} type="button" className="nt-slide" aria-pressed={chosen.includes(i)} onClick={e => click(i, e.shiftKey)}
            aria-label={`Slide ${i + 1}${s.title ? `, ${s.title}` : ''}`}>
            <SlideImage file={pdf.content.file} index={i} width={360} />
            <span className="nt-slide-n" aria-hidden="true">{i + 1}</span>
            <span className="nt-slide-cap" aria-hidden="true">
              {s.title || 'Untitled'}
              <small>{s.whole ? 'The whole slide' : `${s.lines.length} ${s.lines.length === 1 ? 'point' : 'points'}`}</small>
            </span>
            <span className="nt-slide-check" aria-hidden="true"><Check size={15} /></span>
          </button>
        ))}
      </div>
      <div className="nt-sticky">
        <span aria-live="polite">{chosen.length} {chosen.length === 1 ? 'slide' : 'slides'} · {points.length} {points.length === 1 ? 'point' : 'points'}</span>
        <button type="button" className="pill" disabled={!points.length} onClick={() => onPick({
          name: slidesName(pdf.title, chosen),
          // A word joiner each side of a range's dash, so "1–3" never breaks across lines in the summary.
          from: slidesName(pdf.title, chosen).replace(/–/g, '\u2060–\u2060'),
          sourceId: pdf.id, selection: { slides: chosen }, points,
        })}>Continue</button>
      </div>
    </div>
  )
}

/** A PDF or a template in the subject's list: open it, or remove it after asking. The server refuses one a star is made
 * from, saying how many (ruling R16). */
function SourceRow({ item, icon, detail, goes, onOpen, onRemoved }: {
  item: SourceListItem; icon: ReactNode; detail: string; goes: string; onOpen: () => void; onRemoved: () => void
}) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const keepRef = useRef<HTMLButtonElement>(null)
  const askRef = useRef<HTMLButtonElement>(null)
  const wasAsking = useRef(false)

  useEffect(() => {
    if (asking) keepRef.current?.focus()
    else if (wasAsking.current) askRef.current?.focus()
    wasAsking.current = asking
  }, [asking])

  const remove = async () => {
    setBusy(true)
    setError('')
    try {
      await api.del(`/api/sources/${item.id}`)
      onRemoved()
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }
  const keep = () => {
    setAsking(false)
    setError('')
  }

  return (
    <li className="nt-source">
      <div className="nt-source-row">
        <button type="button" className="nt-source-open" onClick={onOpen}>
          {icon}<span>{item.title}</span><small>{detail}</small>
        </button>
        <button ref={askRef} type="button" className="nt-remove" aria-label={`Remove ${item.title}`} title="Remove" onClick={() => setAsking(true)}>
          <Trash2 size={17} aria-hidden="true" />
        </button>
      </div>
      {asking && (
        <div className="nt-ask" role="group" aria-label={`Remove ${item.title}`}>
          {error
            ? <p role="alert">{error}</p>
            : <p><b>Remove {item.title}?</b> {goes}</p>}
          <div className="nt-go">
            {!error && <button type="button" className="nt-danger" disabled={busy} onClick={() => void remove()}>Remove it</button>}
            <button ref={keepRef} type="button" className="pill-glass" onClick={keep}>{error ? 'Close' : 'Keep it'}</button>
          </div>
        </div>
      )}
    </li>
  )
}

// ---------- a template ----------

type Editing = { id: number | null; title: string; prompts: { prompt: string; answer: string }[] }

function TemplatePicker({ subject, templates, onChanged, onPick }: { subject: Subject; templates: SourceListItem[]; onChanged: () => void; onPick: Pick }) {
  const [editing, setEditing] = useState<Editing | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const open = async (id: number) => {
    setError('')
    try {
      const t = await api.get<TemplateSource>(`/api/sources/${id}`)
      setEditing({ id: t.id, title: t.title, prompts: t.content.prompts.length ? t.content.prompts : [{ prompt: '', answer: '' }] })
    } catch (e) {
      setError(errorText(e))
    }
  }

  if (!editing) {
    return (
      <>
        <ul className="nt-sources">
          <li className="nt-source">
            <button type="button" className="nt-source-open nt-new" onClick={() => setEditing({ id: null, title: '', prompts: [{ prompt: '', answer: '' }, { prompt: '', answer: '' }] })}>
              <Plus size={18} aria-hidden="true" /><span>A new template</span>
            </button>
          </li>
          {templates.map(t => (
            <SourceRow key={t.id} item={t} icon={<LayoutList size={18} aria-hidden="true" />}
              detail={`${t.meta.prompts ?? 0} ${t.meta.prompts === 1 ? 'prompt' : 'prompts'}`}
              goes="Its prompts go with it." onOpen={() => void open(t.id)} onRemoved={onChanged} />
          ))}
        </ul>
        {error && <p className="nt-error" role="alert">{error}</p>}
      </>
    )
  }

  const set = (i: number, k: 'prompt' | 'answer', v: string) => setEditing({ ...editing, prompts: editing.prompts.map((p, j) => (j === i ? { ...p, [k]: v } : p)) })
  const filled = editing.prompts.filter(p => p.prompt.trim() && p.answer.trim())
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const title = editing.title.trim()
      const src = editing.id
        ? await api.put<Source>(`/api/sources/${editing.id}`, { title, content: { prompts: filled } })
        : await api.post<Source>('/api/sources', { subjectId: subject.id, kind: 'template', title, content: { prompts: filled } })
      onChanged()
      // The step stays mounted while done: coming back to it edits this template, never a second copy.
      setEditing({ ...editing, id: src.id })
      setBusy(false)
      onPick({ name: title, from: title, sourceId: src.id, selection: { prompts: null }, points: templatePoints(filled) })
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <div className="nt-template">
      <label className="nt-label" htmlFor="nt-template-title">What it's about</label>
      <input id="nt-template-title" className="nt-field" placeholder="For example: Cryptography basics" maxLength={NAME_MAX}
        value={editing.title} onChange={e => setEditing({ ...editing, title: e.target.value })} />
      <ol className="nt-prompts">
        {editing.prompts.map((p, i) => (
          <li key={i} className="nt-prompt">
            <span className="nt-prompt-n" aria-hidden="true">{i + 1}</span>
            <div className="nt-prompt-fields">
              <input className="nt-field" aria-label={`Prompt ${i + 1}`} placeholder="A prompt, for example: The TCP handshake" maxLength={300}
                value={p.prompt} onChange={e => set(i, 'prompt', e.target.value)} />
              <textarea className="nt-field" aria-label={`Answer ${i + 1}`} placeholder="The answer. Each sentence or line becomes a point." rows={3} maxLength={4000}
                value={p.answer} onChange={e => set(i, 'answer', e.target.value)} />
            </div>
            <button type="button" className="nt-remove" aria-label={`Remove prompt ${i + 1}`} title="Remove"
              onClick={() => setEditing({ ...editing, prompts: editing.prompts.filter((_, j) => j !== i) })}>
              <X size={17} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
      <button type="button" className="nt-change nt-add" onClick={() => setEditing({ ...editing, prompts: [...editing.prompts, { prompt: '', answer: '' }] })}>
        <Plus size={16} aria-hidden="true" />Add a prompt
      </button>
      {error && <p className="nt-error" role="alert">{error}</p>}
      <div className="nt-go">
        <button type="button" className="pill" disabled={busy || !editing.title.trim() || !filled.length} onClick={() => void save()}>Save and continue</button>
        <button type="button" className="pill-glass" onClick={() => { setEditing(null); setError('') }}>Cancel</button>
      </div>
    </div>
  )
}

// ---------- key facts ----------

function FactsPicker({ subject, onPick, onKind }: { subject: Subject; onPick: Pick; onKind: (k: Kind) => void }) {
  const [facts, setFacts] = useState<KeyFact[] | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    setError('')
    api.get<{ facts: KeyFact[] }>(`/api/keyfacts/${subject.id}`).then(d => setFacts(d.facts)).catch(e => setError(errorText(e)))
  }, [subject.id])
  useEffect(load, [load])

  if (!facts) {
    return error
      ? <div className="nt-elsewhere"><p role="alert">{error}</p><div className="nt-go"><button type="button" className="pill-glass" onClick={load}>Try again</button></div></div>
      : <p className="nt-quiet">Finding the key facts…</p>
  }
  if (!facts.length) return <Elsewhere line={`No key facts marked in ${subject.code} yet. Mark them in a note with the bookmark button.`} not="keyfacts" onKind={onKind} />
  const name = `${subject.code} key facts`
  return (
    <div className="nt-facts">
      <ul>{facts.slice(0, 8).map(f => <li key={f.key}>{f.text || 'A picture'}<small>{f.note}</small></li>)}</ul>
      {facts.length > 8 && <p className="nt-quiet">And {facts.length - 8} more.</p>}
      <div className="nt-go">
        <button type="button" className="pill" onClick={() => onPick({ name, from: `${facts.length} key ${facts.length === 1 ? 'fact' : 'facts'}`, sourceId: null, selection: { keyfacts: subject.id }, points: factPoints(facts) })}>
          Continue with {facts.length} {facts.length === 1 ? 'fact' : 'facts'}
        </button>
      </div>
    </div>
  )
}

// ---------- naming it and adding it ----------

function NameIt({ subject, draft, onDraft }: { subject: Subject; draft: Draft; onDraft: (d: Draft) => void }) {
  const [tidying, setTidying] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const add = async () => {
    setBusy(true)
    setError('')
    try {
      const t = await api.post<TopicFull>('/api/topics', {
        subjectId: subject.id, sourceId: draft.sourceId, name: draft.name.trim(), selection: draft.selection, points: draft.points,
      })
      navigate(`/sky?subject=${t.subjectId}&star=${t.id}`)
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  const count = draft.points.length
  return (
    <div className="nt-name">
      <label className="nt-label" htmlFor="nt-name-field">Its name</label>
      <input id="nt-name-field" className="nt-field nt-name-field" value={draft.name} maxLength={NAME_MAX}
        onChange={e => onDraft({ ...draft, name: e.target.value })} />
      <p className="nt-quiet">{count === 1 ? '1 point' : `${count} points`} to recall.</p>
      {tidying
        ? <PointTidy points={draft.points} saveLabel="Use these points" onCancel={() => setTidying(false)}
            onSave={points => { onDraft({ ...draft, points }); setTidying(false) }} />
        : <button type="button" className="pill-glass nt-tidy" onClick={() => setTidying(true)}><Sparkles size={16} aria-hidden="true" />Tidy the points first</button>}
      {error && <p className="nt-error" role="alert">{error}</p>}
      {!tidying && (
        <div className="nt-go nt-add-star">
          <button type="button" className="pill" disabled={busy || !draft.name.trim() || !count} onClick={() => void add()}>Add the star</button>
        </div>
      )}
    </div>
  )
}
