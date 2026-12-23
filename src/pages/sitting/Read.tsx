import { useEffect, useMemo, useRef } from 'react'
import type { Ref } from 'react'
import { Material } from '../../components/Material'
import { GoUntil, ReadingTimer, Switch } from './Controls'
import type { Sitting } from './useSitting'

// Step 1, read: the material in one readable column (slides full width), and at the bottom the round's settings and
// "Blank it". A round on the missed points shows only those.
export function ReadStep({ s, materialRef }: { s: Sitting; materialRef: Ref<HTMLDivElement> }) {
  const { data, kind, ids } = s
  const { topic, source, keyFacts } = data
  const heading = useRef<HTMLHeadingElement>(null)
  const only = useMemo(() => (kind === 'missed' ? new Set(ids) : undefined), [kind, ids])
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  const missed = kind === 'missed'
  return (
    <main className="sit-main sit-read" data-slides={source?.kind === 'pdf' || undefined}>
      <div className="sit-read-head">
        <h2 className="sit-step" ref={heading} tabIndex={-1}>
          {missed ? `Read the ${ids.length === 1 ? 'point' : `${ids.length} points`} you missed` : 'Read it properly'}
        </h2>
        <p className="sit-lead">
          {missed ? 'Then blank it and write them down again.' : "When you're ready, blank it and write down everything you remember."}
          {s.tested && !s.rounds.length && " Reading first lights the star, but it won't last any longer than before."}
        </p>
      </div>
      <Material source={source} keyFacts={keyFacts} selection={topic.selection} points={topic.points} only={only} ref={materialRef} />
    </main>
  )
}

/** The read dock: go until, hints for this round when the topic has any (a round on the missed points always shows its
 * headings), the reading timer, and "Blank it". It fades as the material goes. */
export function ReadDock({ s, onBlank, leaving }: { s: Sitting; onBlank: () => void; leaving: boolean }) {
  return (
    <div className="sit-dock sit-dock-read" data-leaving={leaving || undefined} inert={leaving || undefined}>
      <div className="sit-settings" role="group" aria-label="This round">
        <GoUntil value={s.target} onChange={s.setTarget} />
        {s.kind !== 'missed' && (s.hasHints || s.kind === 'hints') && (
          <Switch label="Hints" on={s.kind === 'hints'} onChange={on => s.setKind(on ? 'hints' : 'full')} />
        )}
        <ReadingTimer />
      </div>
      <button type="button" className="pill sit-go" onClick={onBlank}>Blank it</button>
    </div>
  )
}
