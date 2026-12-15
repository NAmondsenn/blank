import type { Stage } from '../../lib/types'
import './stars.css'

// A star as the Stars mockups draw it, one mark per stage, for use inside an SVG in the sky's plane (StarMark), and the
// small icon for lists and the key (StarIcon). The shapes, gradients and filters live in SkyDefs. Every filter sits on
// a shape that never moves; only the group around it animates.

/** How far a label keeps from a star's centre, in the plane: just outside its mark, as the mockups place them. */
export const LABEL_R: Record<Stage, number> = { new: 36, shining: 26, cooling: 22, giant: 38, dying: 60, nova: 88, remnant: 46 }

/** The bright middle of each mark, in the plane: no other star's label covers it, and a tap there picks the star. */
export const CORE_R: Record<Stage, number> = { new: 16, shining: 10, cooling: 9, giant: 26, dying: 32, nova: 28, remnant: 24 }

const TWINKLE = ['st-tw', 'st-tw st-b', 'st-tw st-c']
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

type MarkProps = {
  stage: Stage
  x: number
  y: number
  /** A remnant's fade, 0 to 1: its cloud spreads and dims, never to nothing. */
  fade?: number
  /** Life left, 0 to 1: a red giant swells and a dying star grows as it runs out. */
  life?: number
  /** The constellation's colour, which a remnant's cloud keeps a little of. */
  tint?: string
  /** Any whole number, so neighbouring stars don't twinkle in step. */
  seed?: number
}

export function StarMark({ stage, x, y, fade = 0, life = 0, tint = '#9fb4ff', seed = 0 }: MarkProps) {
  const n = Math.abs(Math.round(seed))
  switch (stage) {
    case 'shining':
      return <use href="#st-shine" x={x} y={y} className={TWINKLE[n % 3]} />
    case 'cooling':
      return <use href="#st-cool" x={x} y={y} className={TWINKLE[(n + 1) % 3]} />
    case 'new':
      return <use href="#st-dust-cloud" x={x} y={y} />
    case 'giant': {
      const r = 26 + 6 * clamp01((0.5 - life) / 0.25)
      return (
        <g className="st-breathe">
          <circle cx={x} cy={y} r={r} fill="url(#st-giant)" filter="url(#st-boil)" />
        </g>
      )
    }
    case 'dying': {
      const r = 36 + 4 * clamp01(1 - life / 0.25)
      return (
        <g>
          <g className="st-unstable">
            <circle cx={x} cy={y} r={r} fill="url(#st-dying)" filter="url(#st-boil)" />
          </g>
          <circle cx={x} cy={y} r={r + 18} fill="none" stroke="#ff5a2f" strokeOpacity={0.5} strokeWidth={1.2} strokeDasharray="3 7" />
        </g>
      )
    }
    case 'nova':
      return (
        <g style={{ mixBlendMode: 'screen' }}>
          <circle cx={x} cy={y} r={66} fill="#ff4fa8" opacity={0.35} filter="url(#st-neb)" />
          <circle cx={x} cy={y} r={48} fill="#58d6ff" opacity={0.3} filter="url(#st-neb2)" />
          <circle className="st-shock" cx={x} cy={y} r={90} fill="none" stroke="#bff3ff" strokeWidth={2.5} />
          <circle className="st-flash" cx={x} cy={y} r={26} fill="url(#st-nova)" />
        </g>
      )
    case 'remnant': {
      const f = clamp01(fade)
      const s = 1 + 0.3 * f
      return (
        <g opacity={1 - 0.65 * f} transform={`translate(${x} ${y}) scale(${s}) translate(${-x} ${-y})`}>
          <g style={{ mixBlendMode: 'screen' }} className="st-drift">
            {n % 2 === 0 ? (
              <>
                <circle cx={x} cy={y} r={46} fill="#ff6fb0" opacity={0.28} filter="url(#st-neb)" />
                <circle cx={x + 8} cy={y - 4} r={30} fill={tint} opacity={0.2} filter="url(#st-neb2)" />
              </>
            ) : (
              <>
                <circle cx={x} cy={y} r={42} fill="#ff8a6f" opacity={0.26} filter="url(#st-neb2)" />
                <circle cx={x - 8} cy={y + 6} r={26} fill={tint} opacity={0.22} filter="url(#st-neb)" />
              </>
            )}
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
