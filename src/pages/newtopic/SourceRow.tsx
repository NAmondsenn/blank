import type { ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { useAskFirst } from '../../lib/hooks'
import type { SourceListItem } from '../../lib/types'

/** A PDF or a note in the subject's list: open it, or remove it after asking. The server refuses one a topic is made
 * from, saying how many (ruling R16); its sentence takes the question's place and "Close" the keyboard's focus.
 * `actions` are more buttons beside Remove (a note's Edit or Refresh), `after` a line under the row (what one said). */
export function SourceRow({ item, icon, detail, goes, onOpen, onRemoved, actions, after }: {
  item: SourceListItem; icon: ReactNode; detail: string; goes: string; onOpen: () => void; onRemoved: () => void
  actions?: ReactNode; after?: ReactNode
}) {
  const { asking, busy, error, ask, keep, run, askRef, keepRef } = useAskFirst()
  const remove = () => run(async () => {
    await api.del(`/api/sources/${item.id}`)
    onRemoved()
  })

  return (
    <li className="nt-source">
      <div className="nt-source-row">
        <button type="button" className="nt-source-open" onClick={onOpen}>
          {icon}<span>{item.title}</span><small>{detail}</small>
        </button>
        {actions}
        <button ref={askRef} type="button" className="nt-remove" aria-label={`Remove ${item.title}`} title="Remove" onClick={ask}>
          <Trash2 size={17} aria-hidden="true" />
        </button>
      </div>
      {after}
      {asking && (
        <div className="nt-ask" role="group" aria-label={`Remove ${item.title}`}>
          {/* Keyed, so the alert is a new element and is read out, not the question's paragraph changed. */}
          {error
            ? <p key="error" role="alert">{error}</p>
            : <p key="ask"><b>Remove {item.title}?</b> {goes}</p>}
          <div className="nt-go">
            {!error && <button type="button" className="nt-danger" disabled={busy} onClick={() => void remove()}>Remove it</button>}
            <button ref={keepRef} type="button" className="pill-glass" onClick={keep}>{error ? 'Close' : 'Keep it'}</button>
          </div>
        </div>
      )}
    </li>
  )
}
