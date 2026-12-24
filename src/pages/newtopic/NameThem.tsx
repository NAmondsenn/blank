// The last step when each heading of a note makes a topic: their names, each to change or leave out, and adding them all
// at once. Then what was added, and the two ways on: to the sky, or back for another note.
import { useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { ApiError, api, errorText } from '../../lib/api'
import { navigate } from '../../lib/router'
import { NAME_MAX, addEach, eachRow, namesTaken, wentIn } from '../../lib/topic'
import type { EachTopic } from '../../lib/topic'
import type { Subject, SubjectTopic } from '../../lib/types'
import type { Several } from './kinds'

export function NameThem({ subject, several, taken, onSeveral, onChanged }: {
  subject: Subject; several: Several; taken: ReadonlySet<string>; onSeveral: (s: Several) => void; onChanged: () => Promise<void> | void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // The names sent when no reply came back, and those the subject had then. The topics may be in all the same, so the next
  // press looks before it sends them again.
  const unsure = useRef<{ sent: string[]; had: ReadonlySet<string> } | null>(null)
  const { topics } = several
  const { ready, label, says } = addEach(topics, taken)
  const change = (i: number, to: Partial<EachTopic>) => onSeveral({ ...several, topics: topics.map((t, j) => (j === i ? { ...t, ...to } : t)) })

  /** How many of the topics sent with no reply are in: all of them, or none. */
  const inAfterAll = async () => {
    if (!unsure.current) return 0
    const { sent, had } = unsure.current
    const now = await api.get<{ topics: SubjectTopic[] }>('/api/sources')
    unsure.current = null
    return wentIn(sent, had, namesTaken(now.topics.filter(t => t.subjectId === subject.id).map(t => t.name))) ? sent.length : 0
  }

  const send = async () => {
    const adding = topics.filter(t => eachRow(t, taken).on)
    try {
      await api.post(`/api/sources/${several.sourceId}/topics`, {
        topics: adding.map(t => ({ name: t.name.trim(), selection: t.selection, points: t.points })),
      })
    } catch (e) {
      // Blank couldn't be reached, or something in front of it answered in its place.
      if (e instanceof ApiError && (!e.status || e.status >= 500)) unsure.current = { sent: adding.map(t => t.name), had: taken }
      throw e
    }
    return adding.length
  }

  const add = async () => {
    setBusy(true)
    setError('')
    try {
      const added = (await inAfterAll()) || (await send())
      onSeveral({ ...several, added })
      void onChanged()
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <div className="nt-them">
      <p className="nt-how">Each is a topic of its own. Change a name, or untick any you don't want.</p>
      <ul className="nt-each" inert={busy || undefined}>
        {topics.map((t, i) => {
          const row = eachRow(t, taken)
          return (
            <li key={i} data-on={row.on || undefined}>
              <button type="button" className="nt-tick" aria-pressed={row.on} aria-label={`Add ${t.name.trim() || `topic ${i + 1}`}`} disabled={!row.can}
                onClick={() => change(i, { on: !row.on })}>
                <span className="nt-box" aria-hidden="true"><Check size={14} /></span>
              </button>
              <input className="nt-field" value={t.name} maxLength={NAME_MAX} aria-label={`Name of topic ${i + 1}`} aria-describedby={`nt-each-${i}`}
                onChange={e => change(i, { name: e.target.value })} />
              <small id={`nt-each-${i}`}>{row.says}</small>
            </li>
          )
        })}
      </ul>
      {says && <p className="nt-quiet">{says}</p>}
      {error && <p className="nt-error" role="alert">{error}</p>}
      <div className="nt-go">
        <button type="button" className="pill" disabled={busy || !ready} onClick={() => void add()}>{busy ? 'Adding them…' : label}</button>
      </div>
    </div>
  )
}

/** Once they are added: to the sky, in place of this page so Back never lands on a form that is done, or another note. */
export function AddedThem({ count, subject, onAgain }: { count: number; subject: Subject; onAgain: () => void }) {
  return (
    <div className="nt-them">
      <p className="nt-how">{count === 1 ? "It's in your sky, ready for its first test." : "They're in your sky, each ready for its first test."}</p>
      <div className="nt-go">
        <button type="button" className="pill" onClick={() => navigate(`/sky?subject=${subject.id}`, true)}>{count === 1 ? 'See it in your sky' : 'See them in your sky'}</button>
        <button type="button" className="pill-glass" onClick={onAgain}>Add from another note</button>
      </div>
    </div>
  )
}
