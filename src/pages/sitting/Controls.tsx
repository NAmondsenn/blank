import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTicking } from '../../lib/clock'
import { clock } from '../../lib/format'
import { countdown, TARGETS } from '../../lib/sitting'
import type { Mark } from '../../lib/types'

// The small controls of a sitting: go until, a switch, the countdowns on screen (reading and paper), which only count
// down (the clock keeps going whatever they say, and the server hears of the step itself, not of them), and the small
// star a point or a target lights.

/** Go until: off, or a full round at a target. A target from the address that isn't one of the choices is kept as one. */
export function GoUntil({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const id = useId()
  const choices = TARGETS.includes(value) ? TARGETS : [...TARGETS, value].sort((a, b) => (a ?? 0) - (b ?? 0))
  return (
    <label className="sit-set" htmlFor={id}>
      <span className="sit-set-name">Go until</span>
      <span className="sit-set-value">{value == null ? 'Off' : `${value}%`}</span>
      <ChevronDown size={15} aria-hidden="true" />
      <select id={id} aria-label="Go until" value={value ?? ''} onChange={e => onChange(e.target.value ? Number(e.target.value) : null)}>
        {choices.map(t => <option key={t ?? 'off'} value={t ?? ''}>{t == null ? 'Off' : `A full round at ${t}%`}</option>)}
      </select>
    </label>
  )
}

/** A setting that is on or off, as a switch. */
export function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="sit-set sit-switch" onClick={() => onChange(!on)}>
      <span className="sit-set-name">{label}</span>
      <i aria-hidden="true" />
    </button>
  )
}

/** A countdown on screen: its length (null for none), when it started, and how it stands now; `elapsed` is the time
 * since it was set (or since it came on screen), which paper shows counting up with none. It draws itself again while a
 * length runs, or all along when `always`. */
export function useCountdown(always = false) {
  const [length, setLength] = useState<number | null>(null)
  const [startedAt, setStartedAt] = useState(() => Date.now())
  const now = Date.now()
  const left = countdown(length, startedAt, now)
  useTicking(always || (length != null && !left.over), 250)
  const start = (minutes: number | null) => {
    setLength(minutes)
    setStartedAt(Date.now())
  }
  return { length, startedAt, start, ...left, elapsed: Math.max(0, (now - startedAt) / 1000) }
}

const READING = [null, 2, 5, 10, 15]

/** The optional reading countdown in the read dock. */
export function ReadingTimer() {
  const id = useId()
  const c = useCountdown()
  // Running, a phone says just the time (pages M1): "4:59 left" would push the row past a 360 px screen's edge.
  const value = c.length == null ? 'Off' : c.over ? "Time's up" : <>{clock(c.left ?? 0)}<span className="sit-long"> left</span></>
  return (
    <label className="sit-set" htmlFor={id} data-running={c.length != null && !c.over ? '' : undefined}>
      <span className="sit-set-name"><span className="sit-long">Reading timer</span><span className="sit-short">Timer</span></span>
      <span className="sit-set-value" aria-hidden={c.length != null && !c.over ? true : undefined}>{value}</span>
      <ChevronDown size={15} aria-hidden="true" />
      <select id={id} aria-label="Reading timer" value={c.length ?? ''} onChange={e => c.start(e.target.value ? Number(e.target.value) : null)}>
        {READING.map(m => <option key={m ?? 'off'} value={m ?? ''}>{m == null ? 'Off' : `${m} minutes`}</option>)}
      </select>
    </label>
  )
}

/** A small star to light: dim (a dashed ring with an ember), lit (the shining star), or half lit (its left half), as a
 * point is marked or a go until target is reached. Decorative: what it says is said in words beside it. */
export function LitStar({ mark, size = 34 }: { mark: Mark; size?: number }) {
  const clip = useId()
  return (
    <svg className="sit-star" data-mark={mark} viewBox="-17 -17 34 34" width={size} height={size} aria-hidden="true" focusable="false">
      {mark === 0.5 && <defs><clipPath id={clip}><rect x="-17" y="-17" width="17" height="34" /></clipPath></defs>}
      <circle className="sit-star-ring" r="9.5" />
      <circle className="sit-star-ember" r="2.3" />
      {mark > 0 && (
        <g className="sit-star-lit" clipPath={mark === 0.5 ? `url(#${CSS.escape(clip)})` : undefined}>
          <use href="#st-i-shining" x="-15" y="-15" width="30" height="30" />
        </g>
      )}
    </svg>
  )
}
