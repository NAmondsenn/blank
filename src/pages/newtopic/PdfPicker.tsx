// A star from lecture slides: a PDF uploaded or picked from the subject's, then its slides.
import { useMemo, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { Check, FileUp, Presentation } from 'lucide-react'
import { api, errorText } from '../../lib/api'
import { readSlides } from '../../lib/pdf'
import { slidePoints } from '../../lib/points'
import { slidesName, starName, tooManyPoints, uploadErrorText } from '../../lib/topic'
import type { SourceListItem, Subject } from '../../lib/types'
import { SlideImage } from '../../components/SlideImage'
import type { PdfSource, Pick } from './kinds'
import { SourceRow } from './SourceRow'

export function PdfPicker({ subject, pdfs, onChanged, onPick }: { subject: Subject; pdfs: SourceListItem[]; onChanged: () => void; onPick: Pick }) {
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
  const tooMany = tooManyPoints(points.length)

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
        <span aria-live="polite">{chosen.length} {chosen.length === 1 ? 'slide' : 'slides'} · {points.length} {points.length === 1 ? 'point' : 'points'}{tooMany && <><br />{tooMany}</>}</span>
        <button type="button" className="pill" disabled={!points.length || !!tooMany} onClick={() => onPick({
          name: slidesName(pdf.title, chosen),
          // A word joiner each side of a range's dash, so "1–3" never breaks across lines in the summary.
          from: slidesName(pdf.title, chosen).replace(/–/g, '\u2060–\u2060'),
          sourceId: pdf.id, selection: { slides: chosen }, points,
        })}>Continue</button>
      </div>
    </div>
  )
}
