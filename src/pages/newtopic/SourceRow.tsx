import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { api, errorText } from '../../lib/api'
import type { SourceListItem } from '../../lib/types'

/** A PDF or a template in the subject's list: open it, or remove it after asking. The server refuses one a star is made
 * from, saying how many (ruling R16). */
export function SourceRow({ item, icon, detail, goes, onOpen, onRemoved }: {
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
