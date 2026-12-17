import { useMemo, useRef } from 'react'
import { useSize } from '../../lib/hooks'
import './stars.css'

// The page's own night behind a map: a deep sky of faint fixed stars, and nothing else (his look, 17 December: the Milky
// Way band went, everywhere). It fills whatever holds it, full width, under the page's panels too, and never moves: maps
// pan and zoom over it.

// The mockups' field: the same seeded stars, as many as suit the area (280 on a 1440 x 900 screen).
function field(count: number) {
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const out: { x: number; y: number; r: number; o: number }[] = []
  for (let i = 0; i < count; i++) {
    const x = rnd() * 100
    const y = rnd() * 100
    const d = rnd() < 0.9 ? 1 + rnd() * 1.4 : 2.2 + rnd() * 1.6
    out.push({ x, y, r: d / 2, o: 0.2 + rnd() * 0.6 })
  }
  return out
}

/** The faint fixed stars behind a page. */
export function NightSky() {
  const ref = useRef<HTMLDivElement>(null)
  const size = useSize(ref)
  const w = size?.w ?? 0
  const h = size?.h ?? 0
  const count = Math.round(Math.min(420, Math.max(60, (280 * w * h) / (1440 * 900))))
  const dots = useMemo(() => field(count), [count])
  return (
    <div className="mw" ref={ref} aria-hidden="true">
      {w > 0 && h > 0 && (
        <svg width={w} height={h} focusable="false">
          {dots.map((d, i) => <circle key={i} cx={`${d.x}%`} cy={`${d.y}%`} r={d.r} fill="#fff" opacity={d.o} />)}
        </svg>
      )}
    </div>
  )
}
