// A star from the subject's key facts: every fact marked in its notes.
import { useCallback, useEffect, useState } from 'react'
import { api, errorText } from '../../lib/api'
import { factPoints } from '../../lib/points'
import type { KeyFact, Subject } from '../../lib/types'
import { Elsewhere } from './Elsewhere'
import type { KINDS, Kind, Pick } from './kinds'

export function FactsPicker({ subject, kinds, onPick, onKind }: { subject: Subject; kinds: typeof KINDS; onPick: Pick; onKind: (k: Kind) => void }) {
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
  if (!facts.length) return <Elsewhere line={`No key facts in ${subject.code} yet. They are the passages marked as key facts in Notes, and come with a note you bring in with From Notes.`} not="keyfacts" kinds={kinds} onKind={onKind} />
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
