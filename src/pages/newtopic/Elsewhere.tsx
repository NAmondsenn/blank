import { KINDS } from './kinds'
import type { Kind } from './kinds'

type Offered = typeof KINDS

/** Nothing of this kind in the subject yet: say so, and offer the other ways in. */
export function Elsewhere({ line, not, kinds, onKind }: { line: string; not: Kind; kinds: Offered; onKind: (k: Kind) => void }) {
  return (
    <div className="nt-elsewhere">
      <p>{line} Try another way in.</p>
      <div className="nt-go">
        {kinds.filter(k => k.kind !== not).map(k => (
          <button key={k.kind} type="button" className="pill-glass" onClick={() => onKind(k.kind)}>{k.title}</button>
        ))}
      </div>
    </div>
  )
}
