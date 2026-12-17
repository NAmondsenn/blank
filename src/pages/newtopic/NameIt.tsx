// The last step: the star's name, its points tidied if wanted, and adding it.
import { useEffect, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { api, errorText } from '../../lib/api'
import { navigate } from '../../lib/router'
import { NAME_MAX, tooManyPoints } from '../../lib/topic'
import type { Subject, TopicFull } from '../../lib/types'
import { PointTidy } from '../../components/PointTidy'
import type { Draft } from './kinds'

export function NameIt({ subject, draft, onDraft }: { subject: Subject; draft: Draft; onDraft: (d: Draft) => void }) {
  const [tidying, setTidying] = useState(false)
  // Done tidying, focus goes back to the button that opened it, as on a star's page.
  const tidyRef = useRef<HTMLButtonElement>(null)
  const backToTidy = useRef(false)
  useEffect(() => {
    if (tidying || !backToTidy.current) return
    backToTidy.current = false
    tidyRef.current?.focus()
  }, [tidying])
  const doneTidying = () => {
    backToTidy.current = true
    setTidying(false)
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const add = async () => {
    setBusy(true)
    setError('')
    try {
      const t = await api.post<TopicFull>('/api/topics', {
        subjectId: subject.id, sourceId: draft.sourceId, name: draft.name.trim(), selection: draft.selection, points: draft.points,
      })
      navigate(`/sky?subject=${t.subjectId}&star=${t.id}`, true) // replaced, so Back never lands on an empty form (pages M3)
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  const count = draft.points.length
  const tooMany = tooManyPoints(count)
  return (
    <div className="nt-name">
      <label className="nt-label" htmlFor="nt-name-field">Its name</label>
      <input id="nt-name-field" className="nt-field nt-name-field" value={draft.name} maxLength={NAME_MAX}
        onChange={e => onDraft({ ...draft, name: e.target.value })} />
      <p className="nt-quiet">{count === 1 ? '1 point' : `${count} points`} to recall.{tooMany && ` ${tooMany}`}</p>
      {tidying
        ? <PointTidy points={draft.points} saveLabel="Use these points" onCancel={doneTidying}
            onSave={points => { onDraft({ ...draft, points }); doneTidying() }} />
        : <button ref={tidyRef} type="button" className="pill-glass nt-tidy" onClick={() => setTidying(true)}><Sparkles size={16} aria-hidden="true" />Tidy the points first</button>}
      {error && <p className="nt-error" role="alert">{error}</p>}
      {!tidying && (
        <div className="nt-go nt-add-star">
          <button type="button" className="pill" disabled={busy || !draft.name.trim() || !count || !!tooMany} onClick={() => void add()}>Add the star</button>
        </div>
      )}
    </div>
  )
}
