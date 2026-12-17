// A star from a template: the subject's templates, or a new one, edited and saved before it is used.
import { useState } from 'react'
import { LayoutList, Plus, X } from 'lucide-react'
import { api, errorText } from '../../lib/api'
import { templatePoints } from '../../lib/points'
import { NAME_MAX } from '../../lib/topic'
import type { Source, SourceListItem, Subject } from '../../lib/types'
import type { Pick, TemplateSource } from './kinds'
import { SourceRow } from './SourceRow'

type Editing = { id: number | null; title: string; prompts: { prompt: string; answer: string }[] }

export function TemplatePicker({ subject, templates, onChanged, onPick }: { subject: Subject; templates: SourceListItem[]; onChanged: () => void; onPick: Pick }) {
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
