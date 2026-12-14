import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, BookOpen, Check, FileUp, KeyRound, LayoutList, Plus, Presentation, Sparkles, Trash2 } from 'lucide-react'
import { api } from '../lib/api'
import { navigate, query } from '../lib/router'
import { readSlides } from '../lib/pdf'
import { factPoints, headingRanges, notePoints, slidePoints, templatePoints } from '../lib/points'
import type { KeyFact, Point, Source, SourceListItem, Subject, TopicFull } from '../lib/types'
import { SlideImage } from '../components/SlideImage'
import { PointTidy } from './Topic'

type Kind = 'note' | 'pdf' | 'template' | 'keyfacts'

const KINDS: { kind: Kind; title: string; line: string; icon: typeof BookOpen }[] = [
  { kind: 'note', title: 'A note', line: 'The whole note, or the sections you pick.', icon: BookOpen },
  { kind: 'pdf', title: 'Lecture slides', line: 'Upload a PDF from Canvas and pick the slides.', icon: Presentation },
  { kind: 'template', title: 'A template', line: 'Your own prompts and answers.', icon: LayoutList },
  { kind: 'keyfacts', title: 'Key facts', line: 'Every fact you marked in this subject.', icon: KeyRound },
]

export function NewTopic({ path }: { path: string }) {
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [sources, setSources] = useState<SourceListItem[]>([])
  const [subjectId, setSubjectId] = useState<number | null>(Number(query(path).get('subject')) || null)
  const [kind, setKind] = useState<Kind | null>(null)
  const [draft, setDraft] = useState<{ name: string; sourceId: number | null; selection: unknown; points: Point[] } | null>(null)
  const [tidying, setTidying] = useState(false)
  const [busy, setBusy] = useState(false)

  const reload = () => api.get<{ sources: SourceListItem[]; subjects: Subject[] }>('/api/sources').then(d => { setSources(d.sources); setSubjects(d.subjects) })
  useEffect(() => { reload() }, [])

  const subject = subjects.find(s => s.id === subjectId) || null
  const mine = sources.filter(s => s.subjectId === subjectId)

  const create = async (start: boolean) => {
    if (!draft || !subject) return
    setBusy(true)
    try {
      const t = await api.post<TopicFull>('/api/topics', { subjectId: subject.id, sourceId: draft.sourceId, name: draft.name, selection: draft.selection, points: draft.points })
      navigate(start ? `/sit/${t.id}?read=1` : `/topic/${t.id}`)
    } finally { setBusy(false) }
  }

  return (
    <div className="new-topic" style={{ '--c': subject?.colour } as React.CSSProperties}>
      <button className="back" onClick={() => (draft ? setDraft(null) : kind ? setKind(null) : navigate('/'))}><ArrowLeft size={17} /> Back</button>
      <h1>New topic</h1>

      <Step n={1} title="Subject" done={!!subject} summary={subject && <><span className="dot" />{subject.code} · {subject.name}</>} onEdit={() => { setSubjectId(null); setKind(null); setDraft(null) }}>
        <div className="subject-pick">
          {subjects.map(s => (
            <button key={s.id} style={{ '--c': s.colour } as React.CSSProperties} onClick={() => setSubjectId(s.id)}>
              <span className="dot" /><strong>{s.code}</strong><small>{s.name}</small>
            </button>
          ))}
        </div>
      </Step>

      {subject && (
        <Step n={2} title="Recall from" done={!!kind} summary={kind && KINDS.find(k => k.kind === kind)!.title} onEdit={() => { setKind(null); setDraft(null) }}>
          <div className="kind-pick">
            {KINDS.map(k => (
              <button key={k.kind} onClick={() => setKind(k.kind)}>
                <k.icon size={22} />
                <strong>{k.title}</strong>
                <small>{k.line}</small>
              </button>
            ))}
          </div>
        </Step>
      )}

      {subject && kind && !draft && (
        <Step n={3} title={kind === 'pdf' ? 'Pick the slides' : kind === 'note' ? 'Pick the note and sections' : kind === 'template' ? 'Your template' : 'Key facts'} done={false}>
          {kind === 'note' && <NotePicker notes={mine.filter(s => s.kind === 'note')} onPick={setDraft} />}
          {kind === 'pdf' && <PdfPicker subject={subject} pdfs={mine.filter(s => s.kind === 'pdf')} onUploaded={reload} onPick={setDraft} />}
          {kind === 'template' && <TemplatePicker subject={subject} templates={mine.filter(s => s.kind === 'template')} onSaved={reload} onPick={setDraft} />}
          {kind === 'keyfacts' && <FactsPicker subject={subject} onPick={setDraft} />}
        </Step>
      )}

      {draft && (
        <Step n={4} title="Name it" done={false}>
          <div className="name-row">
            <input className="text-input" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} maxLength={120} />
            <span className="muted">{draft.points.length} points</span>
          </div>
          {tidying
            ? <PointTidy points={draft.points} saveLabel="Use these points" onSave={pts => { setDraft({ ...draft, points: pts }); setTidying(false) }} />
            : <button className="link" onClick={() => setTidying(true)}><Sparkles size={15} /> Tidy the points first (optional)</button>}
          <div className="actions">
            <button className="btn" disabled={busy || !draft.name.trim()} onClick={() => create(false)}>Save for later</button>
            <button className="btn primary" disabled={busy || !draft.name.trim()} onClick={() => create(true)}>Create and start</button>
          </div>
        </Step>
      )}
    </div>
  )
}

function Step({ n, title, done, summary, onEdit, children }: { n: number; title: string; done: boolean; summary?: React.ReactNode; onEdit?: () => void; children: React.ReactNode }) {
  return (
    <section className={`step ${done ? 'done' : ''}`}>
      <header>
        <span className="step-n">{done ? <Check size={14} /> : n}</span>
        <h2>{title}</h2>
        {done && <span className="step-summary">{summary}</span>}
        {done && onEdit && <button className="link" onClick={onEdit}>Change</button>}
      </header>
      {!done && <div className="step-body">{children}</div>}
    </section>
  )
}

type Pick = (d: { name: string; sourceId: number | null; selection: unknown; points: Point[] }) => void

function NotePicker({ notes, onPick }: { notes: SourceListItem[]; onPick: Pick }) {
  const [note, setNote] = useState<Extract<Source, { kind: 'note' }> | null>(null)
  const [chosen, setChosen] = useState<string[] | null>(null)
  const open = async (id: number) => { setNote(await api.get(`/api/sources/${id}`)); setChosen(null) }
  if (!notes.length) return <p className="muted">No notes in this subject yet. Live, these come straight from Notes.</p>
  if (!note) {
    return (
      <div className="list-pick">
        {notes.map(n => <button key={n.id} onClick={() => open(n.id)}><BookOpen size={17} /><span>{n.title}</span></button>)}
      </div>
    )
  }
  const sections = headingRanges(note.content.blocks).filter(r => r.level <= 2)
  const pts = notePoints(note.title, note.content.blocks, chosen)
  const toggle = (h: string) => setChosen(c => {
    const now = c ?? []
    const next = now.includes(h) ? now.filter(x => x !== h) : [...now, h]
    return next.length ? next : null
  })
  return (
    <div className="section-pick">
      <p className="note-name"><BookOpen size={16} /> {note.title} <button className="link" onClick={() => setNote(null)}>Other note</button></p>
      <button className={`check-row ${chosen == null ? 'on' : ''}`} onClick={() => setChosen(null)}><span className="box" /> Whole note</button>
      {sections.map(s => (
        <button key={s.index} className={`check-row ${chosen?.includes(s.text) ? 'on' : ''}`} onClick={() => toggle(s.text)}>
          <span className="box" /> {s.text}
        </button>
      ))}
      <button className="btn primary" disabled={!pts.length} onClick={() => onPick({
        name: chosen?.length === 1 ? chosen[0] : note.title.replace(/^Week \d+:\s*/, ''),
        sourceId: note.id, selection: { note: note.id, headings: chosen }, points: pts,
      })}>Continue with {pts.length} points</button>
    </div>
  )
}

function PdfPicker({ subject, pdfs, onUploaded, onPick }: { subject: Subject; pdfs: SourceListItem[]; onUploaded: () => void; onPick: Pick }) {
  const [pdf, setPdf] = useState<Extract<Source, { kind: 'pdf' }> | null>(null)
  const [chosen, setChosen] = useState<number[]>([])
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState('')
  const lastClick = useRef<number | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const open = async (id: number) => { setPdf(await api.get(`/api/sources/${id}`)); setChosen([]) }

  const upload = async (file: File) => {
    setError('')
    try {
      setProgress('Reading the slides…')
      const slides = await readSlides(file, (d, t) => setProgress(`Reading slide ${d} of ${t}…`))
      setProgress('Uploading…')
      const { file: name } = await api.upload<{ file: string }>('/api/uploads?kind=pdf', file, 'application/pdf')
      const title = file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || 'Slides'
      const src = await api.post<Extract<Source, { kind: 'pdf' }>>('/api/sources', { subjectId: subject.id, kind: 'pdf', title, content: { file: name, slides } })
      onUploaded()
      setPdf(src)
      setChosen([])
    } catch (e) {
      setError((e as Error).message)
    } finally { setProgress(null) }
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

  const pts = useMemo(() => (pdf ? slidePoints(pdf.content.slides, chosen) : []), [pdf, chosen])

  if (!pdf) {
    return (
      <div className="pdf-pick">
        <div className={`drop ${progress ? 'busy' : ''}`} onClick={() => !progress && input.current?.click()}
          onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) upload(f) }}>
          <FileUp size={26} />
          <strong>{progress || 'Upload a PDF'}</strong>
          {!progress && <small>Drop it here or choose one. Lecture slides from Canvas work best.</small>}
          <input ref={input} type="file" accept="application/pdf" hidden onChange={e => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = '' }} />
        </div>
        {error && <p className="error">{error}</p>}
        {pdfs.length > 0 && (
          <div className="list-pick">
            {pdfs.map(p => <button key={p.id} onClick={() => open(p.id)}><Presentation size={17} /><span>{p.title}</span><small>{p.meta.slides} slides</small></button>)}
          </div>
        )}
      </div>
    )
  }

  const slides = pdf.content.slides
  return (
    <div className="slide-pick">
      <div className="slide-pick-bar">
        <p className="note-name"><Presentation size={16} /> {pdf.title} <button className="link" onClick={() => setPdf(null)}>Other PDF</button></p>
        <div className="slide-pick-actions">
          <span className="muted small">Tap to pick, shift-tap for a range</span>
          <button className="link" onClick={() => setChosen(chosen.length === slides.length ? [] : slides.map((_, i) => i))}>{chosen.length === slides.length ? 'None' : 'All'}</button>
        </div>
      </div>
      <div className="slide-grid">
        {slides.map((s, i) => (
          <button key={i} className={`slide-tile ${chosen.includes(i) ? 'on' : ''}`} onClick={e => click(i, e.shiftKey)}>
            <SlideImage file={pdf.content.file} index={i} width={360} />
            <span className="slide-n">{i + 1}</span>
            <span className="slide-cap">{s.title || 'Untitled'}{s.whole ? ' · whole slide' : ` · ${s.lines.length} ${s.lines.length === 1 ? 'point' : 'points'}`}</span>
            <span className="slide-check"><Check size={14} /></span>
          </button>
        ))}
      </div>
      <div className="sticky-go">
        <span>{chosen.length} slides · {pts.length} points</span>
        <button className="btn primary" disabled={!pts.length} onClick={() => onPick({
          name: chosen.length ? `${pdf.title}, slides ${rangeLabel(chosen)}` : pdf.title,
          sourceId: pdf.id, selection: { slides: chosen }, points: pts,
        })}>Continue</button>
      </div>
    </div>
  )
}

function rangeLabel(xs: number[]) {
  const parts: string[] = []
  let start = xs[0], prev = xs[0]
  for (const x of [...xs.slice(1), Infinity]) {
    if (x === prev + 1) { prev = x; continue }
    parts.push(start === prev ? `${start + 1}` : `${start + 1}–${prev + 1}`)
    start = prev = x
  }
  return parts.join(', ')
}

function TemplatePicker({ subject, templates, onSaved, onPick }: { subject: Subject; templates: SourceListItem[]; onSaved: () => void; onPick: Pick }) {
  const [editing, setEditing] = useState<{ id: number | null; title: string; prompts: { prompt: string; answer: string }[] } | null>(null)
  const [busy, setBusy] = useState(false)

  const open = async (id: number) => {
    const t = await api.get<Extract<Source, { kind: 'template' }>>(`/api/sources/${id}`)
    setEditing({ id: t.id, title: t.title, prompts: t.content.prompts })
  }

  if (!editing) {
    return (
      <div className="list-pick">
        <button className="new" onClick={() => setEditing({ id: null, title: '', prompts: [{ prompt: '', answer: '' }, { prompt: '', answer: '' }] })}><Plus size={17} /><span>New template</span></button>
        {templates.map(t => <button key={t.id} onClick={() => open(t.id)}><LayoutList size={17} /><span>{t.title}</span><small>{t.meta.prompts} prompts</small></button>)}
      </div>
    )
  }

  const set = (i: number, k: 'prompt' | 'answer', v: string) => setEditing({ ...editing, prompts: editing.prompts.map((p, j) => (j === i ? { ...p, [k]: v } : p)) })
  const filled = editing.prompts.filter(p => p.prompt.trim() && p.answer.trim())
  const save = async () => {
    setBusy(true)
    try {
      const body = { subjectId: subject.id, kind: 'template', title: editing.title, content: { prompts: filled } }
      const src = editing.id
        ? await api.put<Source>(`/api/sources/${editing.id}`, { title: editing.title, content: { prompts: filled } })
        : await api.post<Source>('/api/sources', body)
      onSaved()
      onPick({ name: editing.title, sourceId: src.id, selection: { prompts: null }, points: templatePoints(filled) })
    } finally { setBusy(false) }
  }

  return (
    <div className="template-edit">
      <input className="text-input title" placeholder="Topic, for example: Cryptography basics" value={editing.title} onChange={e => setEditing({ ...editing, title: e.target.value })} />
      {editing.prompts.map((p, i) => (
        <div key={i} className="prompt-row">
          <span className="prompt-n">{i + 1}</span>
          <div className="prompt-fields">
            <input placeholder="Prompt, for example: TCP handshake" value={p.prompt} onChange={e => set(i, 'prompt', e.target.value)} />
            <textarea placeholder="The answer. Each sentence or line becomes a point." rows={2} value={p.answer} onChange={e => set(i, 'answer', e.target.value)} />
          </div>
          <button className="icon" title="Remove" onClick={() => setEditing({ ...editing, prompts: editing.prompts.filter((_, j) => j !== i) })}><Trash2 size={15} /></button>
        </div>
      ))}
      <button className="link" onClick={() => setEditing({ ...editing, prompts: [...editing.prompts, { prompt: '', answer: '' }] })}><Plus size={15} /> Add a prompt</button>
      <div className="actions">
        <button className="btn" onClick={() => setEditing(null)}>Cancel</button>
        <button className="btn primary" disabled={busy || !editing.title.trim() || !filled.length} onClick={save}>Save and continue</button>
      </div>
    </div>
  )
}

function FactsPicker({ subject, onPick }: { subject: Subject; onPick: Pick }) {
  const [facts, setFacts] = useState<KeyFact[] | null>(null)
  useEffect(() => { api.get<{ facts: KeyFact[] }>(`/api/keyfacts/${subject.id}`).then(d => setFacts(d.facts)) }, [subject.id])
  if (!facts) return <div className="skeleton strip-sk" />
  if (!facts.length) return <p className="muted">No key facts marked in {subject.code} yet. Mark them in Notes with the bookmark button.</p>
  return (
    <div className="facts-pick">
      <ul>{facts.slice(0, 8).map(f => <li key={f.key}>{f.text || 'Picture'}<small>{f.note}</small></li>)}</ul>
      {facts.length > 8 && <p className="muted small">and {facts.length - 8} more</p>}
      <button className="btn primary" onClick={() => onPick({ name: `${subject.code} key facts`, sourceId: null, selection: { keyfacts: subject.id }, points: factPoints(facts) })}>
        Continue with {facts.length} facts
      </button>
    </div>
  )
}
