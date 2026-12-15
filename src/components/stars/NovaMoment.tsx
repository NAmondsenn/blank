import { useId, useLayoutEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import { Link } from '../../lib/router'
import { novaText } from '../../lib/tonight'
import type { SkyStar } from '../../lib/types'
import { MilkyWay } from './MilkyWay'
import './nova.css'

// The supernova moment (stars-nova): a star he hasn't seen go, shown once, full screen over Tonight. The dying star
// swells, collapses and bursts: a flash, two shock rings, sparks and a cloud of gas that stays. It plays once and holds
// its last frame; with reduced motion the last frame shows still. A modal dialog: focus moves onto it, Escape means
// "Not now", and the page behind can't be reached until it closes. Each layer that animates is its own box, moved and
// faded only, so the filters are drawn once and a phone keeps up. The star is marked seen once, whichever way he
// answers; closing always closes (after a Ctrl or Cmd click on "Reignite it" opened the sitting in another tab, too).

const C = { x: 195, y: 230 } // the star, in the art's 390 x 520 box
/** The sparks: the angle each flies out at, how far and how big. */
const BITS: [number, number, number][] = [[10, 170, 2], [52, 150, 1.6], [96, 180, 2.2], [140, 140, 1.5], [188, 175, 2], [226, 155, 1.4], [270, 185, 2.2], [315, 150, 1.6]]

export function NovaMoment({ star, now, onSeen, onClose }: {
  star: SkyStar; now: number; onSeen: () => void; onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const sent = useRef(false)
  const closed = useRef(false)
  const titleId = useId()
  const textId = useId()

  // Open before the page is first drawn, so Tonight doesn't show for a frame under it.
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    // Focus on the dialog itself: a screen reader says what happened, and Tab goes on to "Reignite it".
    dialog.focus()
    return () => { if (dialog.open) dialog.close() }
  }, [])

  const seen = () => {
    if (sent.current) return
    sent.current = true
    onSeen()
  }
  // "Not now", Escape, or the dialog closed some other way.
  const close = () => {
    seen()
    if (closed.current) return
    closed.current = true
    onClose()
  }
  const when = new Date(star.star.novaAt ?? now).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <dialog
      ref={ref}
      className="nv"
      tabIndex={-1}
      aria-labelledby={titleId}
      aria-describedby={textId}
      onCancel={e => {
        e.preventDefault()
        close()
      }}
      onClose={() => {
        // A close that is followed by opening again (React trying the effect twice in development) is not an answer.
        if (!ref.current?.open) close()
      }}
    >
      <MilkyWay band={false} />
      <NovaArt />
      <div className="nv-text">
        <p className="nv-when">{when}</p>
        <h2 id={titleId}><b>{star.name}</b> went supernova</h2>
        <p id={textId} className="nv-line">{novaText(star.star, now)}</p>
        <Link className="pill nv-go" to={`/sit/${star.id}`} onClick={seen}>Reignite it</Link>
        <button type="button" className="nv-later" onClick={close}>Not now</button>
      </div>
    </dialog>
  )
}

/** The burst, as stars-nova draws it, in layers: the cloud (drifting once it has burst), the rings and sparks, the star
 * and the flash. Its gradients and filters are its own, in a hidden SVG of their own. */
function NovaArt() {
  const box = { viewBox: '0 0 390 520', focusable: 'false' as const, 'aria-hidden': true as const }
  return (
    <div className="nv-art" aria-hidden="true">
      <svg width="0" height="0" className="nv-defs" focusable="false" aria-hidden="true">
        <defs>
          <radialGradient id="nv-dying">
            <stop offset="0" stopColor="#ffc08a" /><stop offset="0.3" stopColor="#ff5a2f" />
            <stop offset="0.65" stopColor="#c41f22" stopOpacity="0.85" /><stop offset="1" stopColor="#7a0f18" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="nv-nova">
            <stop offset="0" stopColor="#fff" /><stop offset="0.22" stopColor="#eafcff" />
            <stop offset="0.5" stopColor="#8ce9ff" stopOpacity="0.55" /><stop offset="1" stopColor="#8ce9ff" stopOpacity="0" />
          </radialGradient>
          <filter id="nv-neb" x="-60%" y="-60%" width="220%" height="220%">
            <feTurbulence type="fractalNoise" baseFrequency="0.02" numOctaves={4} seed={9} result="t" />
            <feDisplacementMap in="SourceGraphic" in2="t" scale="80" xChannelSelector="R" yChannelSelector="G" />
            <feGaussianBlur stdDeviation="6" />
          </filter>
          <filter id="nv-neb2" x="-60%" y="-60%" width="220%" height="220%">
            <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves={4} seed={27} result="t" />
            <feDisplacementMap in="SourceGraphic" in2="t" scale="60" xChannelSelector="R" yChannelSelector="G" />
            <feGaussianBlur stdDeviation="3" />
          </filter>
          <filter id="nv-wisp" x="-60%" y="-60%" width="220%" height="220%">
            <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves={3} seed={31} result="t" />
            <feDisplacementMap in="SourceGraphic" in2="t" scale="70" xChannelSelector="R" yChannelSelector="G" />
            <feGaussianBlur stdDeviation="2.5" />
          </filter>
          <filter id="nv-boil" x="-40%" y="-40%" width="180%" height="180%">
            <feTurbulence type="fractalNoise" baseFrequency="0.07" numOctaves={2} seed={4} result="t" />
            <feDisplacementMap in="SourceGraphic" in2="t" scale="9" />
          </filter>
        </defs>
      </svg>
      <div className="nv-drift">
        <svg {...box} className="nv-layer nv-cloud">
          {/* Each part of the cloud as the mockup leaves it, at 55%; the layer is screened over the night (nova.css). */}
          <circle cx={C.x} cy={C.y} r={150} fill="#ff4fa8" opacity={0.55} filter="url(#nv-neb)" />
          <circle cx={200} cy={226} r={118} fill="#4fd2ff" opacity={0.55} filter="url(#nv-neb2)" />
          <circle cx={190} cy={236} r={74} fill="#ffb15a" opacity={0.55} filter="url(#nv-neb2)" />
          <circle cx={C.x} cy={C.y} r={160} fill="none" stroke="#ffd1ec" strokeWidth={10} opacity={0.55} filter="url(#nv-wisp)" />
        </svg>
      </div>
      <svg {...box} className="nv-layer nv-burst">
        <circle className="nv-ring" cx={C.x} cy={C.y} r={170} fill="none" stroke="#d9f7ff" strokeWidth={3} />
        <circle className="nv-ring nv-r2" cx={C.x} cy={C.y} r={170} fill="none" stroke="#ff9ad0" strokeWidth={1.5} />
        <g fill="#fff">
          {BITS.map(([a, d, r]) => (
            <circle key={a} className="nv-bit" cx={C.x} cy={C.y} r={r} style={{ '--a': `${a}deg`, '--d': `${d}px` } as CSSProperties} />
          ))}
        </g>
      </svg>
      <svg {...box} className="nv-layer nv-star">
        <circle cx={C.x} cy={C.y} r={64} fill="url(#nv-dying)" filter="url(#nv-boil)" />
      </svg>
      <svg {...box} className="nv-layer nv-flash">
        <circle cx={C.x} cy={C.y} r={70} fill="url(#nv-nova)" />
      </svg>
    </div>
  )
}
