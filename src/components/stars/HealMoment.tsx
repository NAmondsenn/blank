import { useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Link } from '../../lib/router'
import { countdownText, examSoonText, sparkle, verbFor } from '../../lib/sky'
import { healWords, marksSpoken, marksText, roundChip } from '../../lib/sitting'
import type { HealArt, HealWords } from '../../lib/sitting'
import { minutesText } from '../../lib/tonight'
import type { RoundSummary, SittingEnd, Stage } from '../../lib/types'
import { NightSky } from './NightSky'
import { StarIcon } from './Star'
import './heal.css'

// The heal moment (stars-heal), after Finish: what the sitting did to the star, in look A's flat shapes. Healed, the
// star in trouble pulls itself together, two rings go out and a flat sparkle grows in its place, blue-white (or warm, if
// it is cooling); a first light draws its dashed ring of dust in to a sparkle; a star still in trouble doesn't burst, it
// steadies; a lit star brightens. Then the rounds as chips, the sitting's minutes (in Tidal when Tidal counted them),
// the star to heal next and the way back to the sky. It plays once and holds its last frame; with reduced motion the
// last frame shows still. A modal dialog, as the supernova moment is: focus moves onto it, Escape closes it (the finished
// sitting is behind it), and the page behind can't be reached until then. Each layer that moves is its own box, moved
// and faded only, and nothing in it is filtered.

export function HealMoment({ name, end, backHref, now, onClose }: {
  name: string; end: SittingEnd; backHref: string; now: number; onClose: () => void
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
      <NightSky />
      <HealArtwork art={words.art} from={end.before.stage} to={end.after.stage} />
      <div className="hl-text" data-stage={words.stage}>
        <p className="hl-tag"><i aria-hidden="true" />{words.tag}</p>
        <h2 id={titleId}><b>{name}</b> {words.rest}</h2>
        <p id={textId} className="hl-line"><HealLine words={words} /></p>
        <RoundChips rounds={end.rounds} seconds={end.seconds} counted={end.tidal === 'counted'} />
        <Onwards end={end} backHref={backHref} now={now} />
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

/** The star to do next, if one needs doing, with the exam that puts it first or how long it has, and the way back to the
 * sky (each in place of this sitting's page). */
export function Onwards({ end: { next, nextExam }, backHref, now }: { end: SittingEnd; backHref: string; now: number }) {
  const line = nextExam ? examSoonText(nextExam) : next ? countdownText(next.star, now, { short: true }) : ''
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
      <Link className={next ? 'hl-back' : 'pill hl-go'} to={backHref} replace>Back home</Link>
    </>
  )
}

// ---------- the art ----------

const C = { x: 195, y: 210 } // the star, in the art's 390 x 440 box (stars-heal)

/** One stage of star as the moment draws it, round the art's centre: its flat mark from the map, larger. A lit star's
 * halo is drawn apart (Halo), behind it. */
function StageArt({ stage }: { stage: Stage }): ReactNode {
  switch (stage) {
    case 'shining':
      return <path d={sparkle(98, 0.22)} fill="#f6f8ff" />
    case 'cooling':
      return <path d={sparkle(70, 0.26)} fill="#ffd77a" />
    case 'giant':
      return <><circle r={64} fill="#ff8a3d" /><circle r={31} fill="#ffc285" /></>
    case 'dying':
      return (
        <>
          <circle r={104} fill="none" stroke="#ff5a2f" strokeOpacity={0.6} strokeWidth={2.4} strokeDasharray="6 12" />
          <circle r={56} fill="#f2452f" />
          <circle r={25} fill="#ffa27a" />
        </>
      )
    case 'nova':
      return (
        <>
          <circle r={130} fill="none" stroke="#bff3ff" strokeWidth={3} strokeDasharray="10 14" />
          <circle r={50} fill="#7fe7ff" />
          <circle r={24} fill="#fff" />
        </>
      )
    case 'remnant':
      return <circle r={112} fill="none" stroke="#e7a6d2" strokeOpacity={0.85} strokeWidth={4} strokeDasharray="5 12" />
    case 'new':
      return <circle r={40} fill="#141638" stroke="#a69bd6" strokeWidth={3.4} strokeDasharray="8 8" />
  }
}

/** A lit star's halo, a flat disc behind it, and a shining star's smaller sparkle across it: grown in once it is born. */
function Halo({ stage }: { stage: Stage }) {
  if (stage === 'shining') {
    return (
      <g className="hl-glow">
        <circle r={113} fill="#9db8ff" fillOpacity={0.13} />
        <path d={sparkle(54, 0.3)} transform="rotate(45)" fill="#cfe0ff" fillOpacity={0.75} />
      </g>
    )
  }
  if (stage === 'cooling') return <g className="hl-glow"><circle r={80} fill="#ffc35a" fillOpacity={0.13} /></g>
  return null
}

/** The moment's art, in layers: the star as it was, the rings of a burst, the halo of the star as it is now and then
 * the star itself. Flat shapes only, as on the map. */
function HealArtwork({ art, from, to }: { art: HealArt; from: Stage; to: Stage }) {
  const box = { viewBox: '0 0 390 440', focusable: 'false' as const, 'aria-hidden': true as const }
  const at = `translate(${C.x} ${C.y})`
  const burst = art === 'burst' || art === 'light'
  return (
    <div className="hl-art" aria-hidden="true">
      {art !== 'still' && (
        <svg {...box} className="hl-layer hl-before"><g transform={at}><Halo stage={from} /><StageArt stage={from} /></g></svg>
      )}
      {burst && (
        <svg {...box} className="hl-layer hl-burst">
          <g transform={at}>
            <circle className="hl-ring" r={160} fill="none" stroke="#e8f1ff" strokeWidth={3} />
            {art === 'burst' && <circle className="hl-ring hl-ring-2" r={120} fill="none" stroke="#9fc0ff" strokeWidth={2.4} strokeDasharray="6 10" />}
          </g>
        </svg>
      )}
      <svg {...box} className="hl-layer hl-halo"><g transform={at}><Halo stage={to} /></g></svg>
      <svg {...box} className="hl-layer hl-after"><g transform={at}><StageArt stage={to} /></g></svg>
    </div>
  )
}
