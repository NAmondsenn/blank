import type { Stage } from '../../lib/types'
import './stars.css'

// A star in look A's flat shapes (his pick, 17 December), one mark per stage, for use inside an SVG in the sky's plane
// (StarMark), and the small icon for lists and the key (StarIcon). The shapes and gradients live in SkyDefs. Nothing is
// blurred or filtered; only groups animate, by transform or opacity. How far labels keep from each mark is in lib/sky.ts.

const TWINKLE = ['st-tw', 'st-tw st-b', 'st-tw st-c']
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

type MarkProps = {
  stage: Stage
  x: number
  y: number
  /** A remnant's fade, 0 to 1: its ring spreads and dims, never to nothing. */
  fade?: number
  /** Life left, 0 to 1: a red giant swells and a dying star grows as it runs out. */
  life?: number
  /** Any whole number, so neighbouring stars don't twinkle in step. */
  seed?: number
}

export function StarMark({ stage, x, y, fade = 0, life = 0, seed = 0 }: MarkProps) {
  const n = Math.abs(Math.round(seed))
  switch (stage) {
    case 'shining':
      return <use href="#st-shine" x={x} y={y} className={TWINKLE[n % 3]} />
    case 'cooling':
      return <use href="#st-cool" x={x} y={y} className={TWINKLE[(n + 1) % 3]} />
    case 'new':
      return <use href="#st-dust-cloud" x={x} y={y} />
    case 'giant': {
      // A flat disc, pale in the middle.
      const r = 26 + 6 * clamp01((0.5 - life) / 0.25)
      return (
        <g className="st-breathe">
          <circle cx={x} cy={y} r={r} fill="url(#st-giant)" />
        </g>
      )
    }
    case 'dying': {
      // A flat disc, and the dashed ring of its countdown.
      const r = 36 + 4 * clamp01(1 - life / 0.25)
      return (
        <g>
          <g className="st-unstable">
            <circle cx={x} cy={y} r={r} fill="url(#st-dying)" />
          </g>
          <circle cx={x} cy={y} r={r + 18} fill="none" stroke="#ff5a2f" strokeOpacity={0.5} strokeWidth={1.2} strokeDasharray="3 7" />
        </g>
      )
    }
    case 'nova':
      // A flat white and blue disc, and a dashed shock ring going out from it.
      return (
        <g>
          <circle className="st-shock" cx={x} cy={y} r={90} fill="none" stroke="#bff3ff" strokeWidth={2.4} strokeDasharray="6 9" />
          <circle className="st-flash" cx={x} cy={y} r={26} fill="url(#st-nova)" />
        </g>
      )
    case 'remnant': {
      // One dotted ring, spreading and dimming as it fades.
      const f = clamp01(fade)
      const s = 1 + 0.3 * f
      return (
        <g opacity={1 - 0.65 * f} transform={`translate(${x} ${y}) scale(${s}) translate(${-x} ${-y})`}>
          <g className="st-drift">
            <circle cx={x} cy={y} r={n % 2 === 0 ? 46 : 42} fill="none" stroke="#e7a6d2" strokeOpacity={0.85} strokeWidth={2.6} strokeDasharray="3 7" />
          </g>
        </g>
      )
    }
  }
}

/** A star's stage as a small still icon, 24 to 30 px, for lists and the key. Decorative unless given a label. */
export function StarIcon({ stage, size = 26, fade = 0, label }: { stage: Stage; size?: number; fade?: number; label?: string }) {
  return (
    <svg className="st-icon" width={size} height={size} focusable="false" {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      <use href={`#st-i-${stage}`} opacity={stage === 'remnant' ? 1 - 0.65 * clamp01(fade) : undefined} />
    </svg>
  )
}
