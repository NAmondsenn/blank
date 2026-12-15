import { X } from 'lucide-react'
import { useTicking } from '../../lib/clock'
import { clock } from '../../lib/format'
import { readableColour } from '../../lib/sky'
import { roundLabel } from '../../lib/sitting'
import { StarIcon } from '../../components/stars/Star'
import type { Sitting } from './useSitting'

// The sitting's bar: the topic's star small beside its name, its constellation and the round, the clock counting up
// (and "Counting in Tidal" while Tidal's timer counts it), and the way out, which asks first. The clock alone draws
// itself each second; nothing else on the page does for it.
export function Bar({ s, onClose }: { s: Sitting; onClose: () => void }) {
  const { data, phase, kind, n, last, tidal } = s
  const { topic, subject } = data
  // Once finished, the star as the sitting left it.
  const star = s.end?.after ?? data.star
  const label = phase === 'done' ? '' : phase === 'result' && last ? roundLabel(last.kind, last.n) : roundLabel(kind, n)
  const going = phase !== 'done'
  return (
    <header className="sit-bar">
      <div className="sit-who">
        <StarIcon stage={star.stage} size={30} fade={star.fade} />
        <div className="sit-who-words">
          <h1 className="sit-name">{topic.name}</h1>
          <p className="sit-meta">
            <span className="sit-code" style={{ color: readableColour(subject.colour) }}>{subject.code}</span>
            {label && <span>{label}</span>}
          </p>
        </div>
      </div>
      {going && (
        <div className="sit-time">
          <Clock seconds={s.clock.seconds} />
          {tidal === 'counting' && <span className="sit-tidal"><i aria-hidden="true" />Counting in Tidal</span>}
        </div>
      )}
      {going && (
        <button type="button" className="sit-close" aria-label="End the sitting" title="End the sitting" onClick={onClose}>
          <X size={20} aria-hidden="true" />
        </button>
      )}
    </header>
  )
}

/** The time so far, read from the sitting's clock each second. */
function Clock({ seconds }: { seconds: () => number }) {
  useTicking()
  return <span className="sit-clock" role="timer"><span className="sr-only">Time so far </span>{clock(seconds())}</span>
}
