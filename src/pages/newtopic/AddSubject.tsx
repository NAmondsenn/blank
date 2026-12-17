// Adding a subject in the first step (his look, 17 December): a card the size of the subject cards, which opens a small
// form in its place. A Tidal account's subject is made in Tidal, so Notes and GetFlashed get it too; a sample's stays in
// Blank. A name the same as a subject's gives that subject back.
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, Ref } from 'react'
import { Plus } from 'lucide-react'
import { api, errorText } from '../../lib/api'
import type { Subject } from '../../lib/types'

/** The longest name a subject may have, as the server checks it. */
const SUBJECT_NAME = 80

/** The "Add a subject" card, in the grid with the subject cards. */
export function AddSubjectCard({ onOpen, cardRef }: { onOpen: () => void; cardRef?: Ref<HTMLButtonElement> }) {
  return (
    <button ref={cardRef} type="button" className="nt-subject nt-subject-add" onClick={onOpen}>
      <Plus size={16} aria-hidden="true" />
      <b>Add a subject</b>
    </button>
  )
}

/** The form: one field and its two buttons. Without `onCancel` (no subjects yet) there is nothing to go back to. */
export function AddSubjectForm({ onAdded, onCancel }: { onAdded: (subject: Subject) => void; onCancel?: () => void }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fieldRef = useRef<HTMLInputElement>(null)
  useEffect(() => { fieldRef.current?.focus() }, [])

  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || !name.trim()) return
    setBusy(true)
    setError('')
    try {
      const { subject } = await api.post<{ subject: Subject }>('/api/subjects', { name: name.trim() })
      onAdded(subject)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <form className="nt-add-subject" onSubmit={e => void add(e)}>
      <label className="nt-label" htmlFor="nt-subject-field">Subject name</label>
      <input id="nt-subject-field" ref={fieldRef} className="nt-field" maxLength={SUBJECT_NAME} autoComplete="off"
        placeholder="For example CSC2031 Security Programming" value={name} onChange={e => setName(e.target.value)} />
      {error && <p className="nt-error" role="alert">{error}</p>}
      <div className="nt-go">
        <button type="submit" className="pill" disabled={busy || !name.trim()}>Add subject</button>
        {onCancel && <button type="button" className="pill-glass" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  )
}
