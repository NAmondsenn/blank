import { useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Link } from '../../lib/router'
import { countdownText, verbFor } from '../../lib/sky'
import { healWords, marksSpoken, marksText, roundChip } from '../../lib/sitting'
import type { HealArt, HealWords } from '../../lib/sitting'
import { minutesText } from '../../lib/tonight'
import type { RoundSummary, SittingEnd, SkyStar, Stage } from '../../lib/types'
import { MilkyWay } from './MilkyWay'
import { StarIcon } from './Star'
import './heal.css'

// The heal moment (stars-heal), after Finish: what the sitting did to the star. Healed, the star in trouble pulls itself
// together, flashes and comes back blue-white (or warm, if it is cooling); a first light condenses its dust into a star;
// a star still in trouble doesn't burst, it steadies; a lit star brightens. Then the rounds as chips, the sitting's
// minutes (in Tidal when Tidal counted them), the star to heal next and the way back to the sky. It plays once and holds its last
// frame; with reduced motion the last frame shows still. A modal dialog, as the supernova moment is: focus moves onto
// it, Escape closes it (the finished sitting is behind it), and the page behind can't be reached until then. Each layer
// that moves is its own box, moved and faded only, so its filters are drawn once.

export function HealMoment({ name, end, skyHref, now, onClose }: {
  name: string; end: SittingEnd; skyHref: string; now: number; onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const closed = useRef(false)
  const titleId = useId()
  const textId = useId()
  const words = healWords(end, now)

  // Open before the page is first drawn, so the finished page doesn't show for a frame under it.
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    dialog.focus()
    return () => { if (dialog.open) dialog.close() }
  }, [])
  const close = () => {
    if (closed.current) return
    closed.current = true
    onClose()
  }

  return (
    <dialog
      ref={ref}
      className="hl"
      data-art={words.art}
      tabIndex={-1}
      aria-labelledby={titleId}
      aria-describedby={textId}
      onCancel={e => {
        e.preventDefault()
        close()
      }}
      onClose={() => {
        // A close followed by opening again (React trying the effect twice in development) is not an answer.
        if (!ref.current?.open) close()
      }}
    >
      <MilkyWay band={false} />
      <HealArtwork art={words.art} from={end.before.stage} to={end.after.stage} />
      <div className="hl-text" data-stage={words.stage}>
        <p className="hl-tag"><i aria-hidden="true" />{words.tag}</p>
        <h2 id={titleId}><b>{name}</b> {words.rest}</h2>
        <p id={textId} className="hl-line"><HealLine words={words} /></p>
        <RoundChips rounds={end.rounds} seconds={end.seconds} counted={end.tidal === 'counted'} />
        <Onwards next={end.next} skyHref={skyHref} now={now} />
      </div>
    </dialog>
  )
}

/** "4 of 4 this round. It should stay bright for about 3 weeks.", a half said aloud as one. */
export function HealLine({ words }: { words: HealWords }) {
  if (words.got == null) return <>{words.next}</>
  return (
    <>
      <span aria-hidden="true">{marksText(words.got)}</span>
      <span className="sr-only">{marksSpoken(words.got)}</span> of {words.total} this round. {words.next}
    </>
  )
}

/** The sitting's rounds as chips, and its minutes: "in Tidal" when Tidal counted them, plain when it didn't. */
export function RoundChips({ rounds, seconds, counted }: { rounds: RoundSummary[]; seconds?: number; counted?: boolean }) {
  return (
    <ul className="hl-rounds" aria-label="Rounds">
      {rounds.map(r => {
        const chip = roundChip(r)
        return (
          <li key={r.n} data-kind={r.kind}>
            <span aria-hidden="true">{chip.label} <b>{chip.score}</b></span>
            <span className="sr-only">{chip.spoken}</span>
          </li>
        )
      })}
      {seconds != null && (counted
        ? <li data-kind="tidal">{minutesText(seconds)} <b>in Tidal</b></li>
        : <li data-kind="time">{minutesText(seconds)}</li>)}
    </ul>
  )
}

/** The star to heal next, if any star needs him, and the way back to the sky (each in place of this sitting's page). */
export function Onwards({ next, skyHref, now }: { next: SkyStar | null; skyHref: string; now: number }) {
  const line = next ? countdownText(next.star, now, { short: true }) : ''
  return (
    <>
      {next && (
        <div className="hl-next" data-stage={next.star.stage}>
          <StarIcon stage={next.star.stage} size={30} fade={next.star.fade} />
          <span>
            <b>{next.name}</b>
            {line && <small>{line.charAt(0).toUpperCase() + line.slice(1)}</small>}
          </span>
        </div>
      )}
      {next && <Link className="pill hl-go" to={`/sit/${next.id}`} replace>{verbFor(next.star.stage)} next</Link>}
      <Link className={next ? 'hl-back' : 'pill hl-go'} to={skyHref} replace>Back to your sky</Link>
    </>
  )
}

// ---------- the art ----------

const C = { x: 195, y: 210 } // the star, in the art's 390 x 440 box (stars-heal)

/** One stage of star as the moment draws it, round the art's centre. */
function StageArt({ stage }: { stage: Stage }): ReactNode {
  switch (stage) {
    case 'shining':
      return <><circle className="hl-glow" r={120} fill="url(#hl-blue)" /><circle r={9} fill="#fff" /></>
    case 'cooling':
      return <><circle className="hl-glow" r={100} fill="url(#hl-warm)" /><circle r={8} fill="#fff5e0" /></>
    case 'giant':
      return <circle r={82} fill="url(#hl-giant)" filter="url(#hl-boil)" />
    case 'dying':
      return (
        <>
          <circle r={86} fill="url(#hl-dying)" filter="url(#hl-boil)" />
          <circle r={108} fill="none" stroke="#ff5a2f" strokeOpacity={0.5} strokeWidth={1.4} strokeDasharray="3 7" />
        </>
      )
    case 'nova':
      return (
        <g style={{ mixBlendMode: 'screen' }}>
          <circle r={150} fill="#ff4fa8" opacity={0.35} filter="url(#hl-neb)" />
          <circle r={110} fill="#58d6ff" opacity={0.3} filter="url(#hl-neb)" />
          <circle r={56} fill="url(#hl-nova)" />
        </g>
      )
    case 'remnant':
      return (
        <g style={{ mixBlendMode: 'screen' }}>
          <circle r={124} fill="#ff6fb0" opacity={0.28} filter="url(#hl-neb)" />
          <circle cx={14} cy={-8} r={80} fill="#9fb4ff" opacity={0.2} filter="url(#hl-neb)" />
        </g>
      )
    case 'new':
      return <><circle r={92} fill="#2a1f3a" opacity={0.9} filter="url(#hl-dust)" /><circle r={18} fill="#ff9a6a" opacity={0.32} filter="url(#hl-soft)" /></>
  }
}

/** A lit star's spikes, drawn in once it is born. */
function Spikes({ stage }: { stage: Stage }) {
  if (stage !== 'shining' && stage !== 'cooling') return null
  const big = stage === 'shining'
  return (
    <g opacity={big ? 1 : 0.6}>
      <rect x={big ? -160 : -90} y={-1.5} width={big ? 320 : 180} height={3} fill="url(#hl-sh)" />
      <rect x={-1.5} y={big ? -160 : -90} width={3} height={big ? 320 : 180} fill="url(#hl-sv)" />
      {big && (
        <>
          <rect x={-100} y={-0.8} width={200} height={1.6} fill="url(#hl-sh)" transform="rotate(45)" opacity={0.55} />
          <rect x={-100} y={-0.8} width={200} height={1.6} fill="url(#hl-sh)" transform="rotate(-45)" opacity={0.55} />
        </>
      )}
    </g>
  )
}

/** The moment's art, in layers: the star as it was, the rings of a burst, the star as it is now and its spikes. Its
 * gradients and filters are its own, from stars-heal. */
function HealArtwork({ art, from, to }: { art: HealArt; from: Stage; to: Stage }) {
  const box = { viewBox: '0 0 390 440', focusable: 'false' as const, 'aria-hidden': true as const }
  const at = `translate(${C.x} ${C.y})`
  const burst = art === 'burst' || art === 'light'
  return (
    <div className="hl-art" aria-hidden="true">
      <svg width="0" height="0" className="hl-defs" focusable="false" aria-hidden="true">
        <defs>
          <radialGradient id="hl-dying"><stop offset="0" stopColor="#ffc08a" /><stop offset="0.3" stopColor="#ff5a2f" /><stop offset="0.65" stopColor="#c41f22" stopOpacity="0.85" /><stop offset="1" stopColor="#7a0f18" stopOpacity="0" /></radialGradient>
          <radialGradient id="hl-giant"><stop offset="0" stopColor="#ffd9a8" /><stop offset="0.3" stopColor="#ff9a4d" /><stop offset="0.62" stopColor="#e2492b" stopOpacity="0.9" /><stop offset="0.85" stopColor="#a8241c" stopOpacity="0.35" /><stop offset="1" stopColor="#a8241c" stopOpacity="0" /></radialGradient>
          <radialGradient id="hl-blue"><stop offset="0" stopColor="#fff" /><stop offset="0.1" stopColor="#fff" /><stop offset="0.28" stopColor="#d6e6ff" stopOpacity="0.75" /><stop offset="0.6" stopColor="#7ea6ff" stopOpacity="0.2" /><stop offset="1" stopColor="#7ea6ff" stopOpacity="0" /></radialGradient>
          <radialGradient id="hl-warm"><stop offset="0" stopColor="#fff" /><stop offset="0.1" stopColor="#fff6dc" /><stop offset="0.3" stopColor="#ffd88a" stopOpacity="0.62" /><stop offset="0.62" stopColor="#ffb45a" stopOpacity="0.16" /><stop offset="1" stopColor="#ffb45a" stopOpacity="0" /></radialGradient>
          <radialGradient id="hl-nova"><stop offset="0" stopColor="#fff" /><stop offset="0.2" stopColor="#e6fbff" /><stop offset="0.45" stopColor="#7fe7ff" stopOpacity="0.55" /><stop offset="1" stopColor="#7fe7ff" stopOpacity="0" /></radialGradient>
          <linearGradient id="hl-sh" x1="0" x2="1"><stop offset="0" stopColor="#cfe0ff" stopOpacity="0" /><stop offset="0.5" stopColor="#fff" /><stop offset="1" stopColor="#cfe0ff" stopOpacity="0" /></linearGradient>
          <linearGradient id="hl-sv" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#cfe0ff" stopOpacity="0" /><stop offset="0.5" stopColor="#fff" /><stop offset="1" stopColor="#cfe0ff" stopOpacity="0" /></linearGradient>
          <filter id="hl-boil" x="-40%" y="-40%" width="180%" height="180%">
            <feTurbulence type="fractalNoise" baseFrequency="0.07" numOctaves={2} seed={4} result="t" />
            <feDisplacementMap in="SourceGraphic" in2="t" scale="9" />
          </filter>
          <filter id="hl-neb" x="-60%" y="-60%" width="220%" height="220%">
            <feTurbulence type="fractalNoise" baseFrequency="0.022" numOctaves={4} seed={9} result="t" />
            <feDisplacementMap in="SourceGraphic" in2="t" scale="70" xChannelSelector="R" yChannelSelector="G" />
            <feGaussianBlur stdDeviation="5" />
          </filter>
          <filter id="hl-dust" x="-60%" y="-60%" width="220%" height="220%">
            <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves={4} seed={15} result="t" />
            <feDisplacementMap in="SourceGraphic" in2="t" scale="60" xChannelSelector="R" yChannelSelector="G" />
            <feGaussianBlur stdDeviation="6" />
          </filter>
          <filter id="hl-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="8" /></filter>
        </defs>
      </svg>
      {art !== 'still' && (
        <svg {...box} className="hl-layer hl-before"><g transform={at}><StageArt stage={from} /></g></svg>
      )}
      {burst && (
        <svg {...box} className="hl-layer hl-burst">
          <g transform={at}>
            <circle className="hl-ring" r={160} fill="none" stroke="#e8f1ff" strokeWidth={2.5} />
            {art === 'burst' && <circle className="hl-ring hl-ring-2" r={120} fill="none" stroke="#9fc0ff" strokeWidth={1.2} />}
          </g>
        </svg>
      )}
      <svg {...box} className="hl-layer hl-after"><g transform={at}><StageArt stage={to} /></g></svg>
      <svg {...box} className="hl-layer hl-spikes"><g transform={at}><Spikes stage={to} /></g></svg>
    </div>
  )
}
