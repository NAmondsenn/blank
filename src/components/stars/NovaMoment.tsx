import { useId, useLayoutEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import { Link } from '../../lib/router'
import { novaText } from '../../lib/tonight'
import type { SkyStar } from '../../lib/types'
import { NightSky } from './NightSky'
import './nova.css'

// The supernova moment (stars-nova): a star the user hasn't seen go, shown once, full screen over Tonight, in look A's flat
// shapes. The dying star (a flat red disc in its dashed ring) swells, collapses and bursts: a flat blue and white flash,
// two rings and a spray of short rays going out, and what stays: faint flat discs inside a dashed ring and a dotted one.
// It plays once and holds its last frame; with reduced motion the last frame shows still. A modal dialog: focus moves
// onto it, Escape means "Not now", and the page behind can't be reached until it closes. Each layer that animates is its
// own box, moved and faded only, and nothing in it is filtered, so a phone keeps up. The star is marked seen once,
// whichever way the user answers; closing always closes (after a Ctrl or Cmd click on "Reignite it" opened the sitting in
// another tab, too).

const C = { x: 195, y: 230 } // the star, in the art's 390 x 520 box
/** The rays: the angle each flies out at, how far and how big. */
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
      <NightSky />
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

/** The burst, in layers: what stays (drifting once it has burst), the rings and rays, the star and the flash. Flat
 * shapes only, in the map's colours: the dying star's red discs and dashed ring, a supernova's blue and white discs
 * and dashed ring, and the dotted ring a remnant becomes. */
function NovaArt() {
  const box = { viewBox: '0 0 390 520', focusable: 'false' as const, 'aria-hidden': true as const }
  return (
    <div className="nv-art" aria-hidden="true">
      <div className="nv-drift">
        <svg {...box} className="nv-layer nv-cloud">
          <circle cx={C.x} cy={C.y} r={150} fill="#ff6fb0" fillOpacity={0.1} />
          <circle cx={C.x} cy={C.y} r={104} fill="#7fe7ff" fillOpacity={0.12} />
          <circle cx={C.x} cy={C.y} r={150} fill="none" stroke="#e7a6d2" strokeOpacity={0.85} strokeWidth={4} strokeDasharray="5 12" />
          <circle cx={C.x} cy={C.y} r={104} fill="none" stroke="#bff3ff" strokeWidth={3} strokeDasharray="10 14" />
        </svg>
      </div>
      <svg {...box} className="nv-layer nv-burst">
        <circle className="nv-ring" cx={C.x} cy={C.y} r={170} fill="none" stroke="#d9f7ff" strokeWidth={3} />
        <circle className="nv-ring nv-r2" cx={C.x} cy={C.y} r={170} fill="none" stroke="#ff9ad0" strokeWidth={2.4} strokeDasharray="6 10" />
        <g fill="#e6fbff">
          {BITS.map(([a, d, r]) => (
            <rect key={a} className="nv-bit" x={C.x - 4.5 * r} y={C.y - 0.75 * r} width={9 * r} height={1.5 * r} rx={0.75 * r} style={{ '--a': `${a}deg`, '--d': `${d}px` } as CSSProperties} />
          ))}
        </g>
      </svg>
      <svg {...box} className="nv-layer nv-star">
        <circle cx={C.x} cy={C.y} r={92} fill="none" stroke="#ff5a2f" strokeOpacity={0.6} strokeWidth={2.4} strokeDasharray="6 12" />
        <circle cx={C.x} cy={C.y} r={50} fill="#f2452f" />
        <circle cx={C.x} cy={C.y} r={22} fill="#ffa27a" />
      </svg>
      <svg {...box} className="nv-layer nv-flash">
        <circle cx={C.x} cy={C.y} r={62} fill="#7fe7ff" />
        <circle cx={C.x} cy={C.y} r={30} fill="#fff" />
      </svg>
    </div>
  )
}
