import { useMemo, useRef } from 'react'
import { useSize } from '../../lib/hooks'
import './stars.css'

// The page's own night behind a map: faint fixed stars, and the Milky Way, as wide as his red lines (15 December): a band
// from bottom left to top right at 22 degrees, through the middle of the screen, plainly there across about 42% of its
// height and fading out by his lines at half of it, with dark lanes of dust along it and a faintly brighter core. It
// fills whatever holds it, full width, under the page's panels too, and never moves: maps pan and zoom over it. Drawn in
// screen pixels, so the angle and the width are true on any shape of screen.

const ANGLE = -22
const WIDTH = 0.5 // between his lines, as a share of the screen's height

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

// The band's own dust of faint stars, thickest along its middle.
function bandDust(count: number) {
  let seed = 31
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const out: { t: number; d: number; r: number; o: number }[] = []
  for (let i = 0; i < count; i++) {
    const t = rnd() - 0.5
    const d = (rnd() + rnd() + rnd() - 1.5) / 1.5 // roughly normal, -1 to 1
    out.push({ t, d, r: 0.35 + rnd() * 0.55, o: 0.15 + rnd() * 0.4 })
  }
  return out
}

/** stars: the faint fixed stars; band: the Milky Way itself (the supernova moment has the stars alone, as stars-nova). */
export function MilkyWay({ stars = true, band: withBand = true }: { stars?: boolean; band?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const size = useSize(ref)
  const w = size?.w ?? 0
  const h = size?.h ?? 0
  const count = Math.round(Math.min(420, Math.max(60, (280 * w * h) / (1440 * 900))))
  const dots = useMemo(() => (stars ? field(count) : []), [stars, count])
  const dust = useMemo(() => (stars && withBand ? bandDust(Math.round(count * 0.8)) : []), [stars, withBand, count])
  // On a tall phone screen the height would make the band swallow the sky: there it goes by a squarer screen.
  const across = WIDTH * Math.min(h, w * 1.3)
  const along = Math.hypot(w, h) + 200
  const band = (top: number, height: number) => ({ x: -along / 2, y: top * across, width: along, height: height * across })
  return (
    <div className="mw" ref={ref} aria-hidden="true">
      {w > 0 && h > 0 && (
        <svg width={w} height={h} focusable="false">
          {dots.map((d, i) => <circle key={i} cx={`${d.x}%`} cy={`${d.y}%`} r={d.r} fill="#fff" opacity={d.o} />)}
          {withBand && (
            <g transform={`translate(${w / 2} ${h / 2}) rotate(${ANGLE})`}>
              <rect {...band(-0.8, 1.6)} fill="url(#st-band-haze)" />
              <rect {...band(-0.62, 1.24)} fill="url(#st-band)" filter="url(#st-milky)" opacity={0.6} />
              {dust.map((d, i) => <circle key={i} cx={d.t * along} cy={d.d * across * 0.5} r={d.r} fill="#fff" opacity={d.o} />)}
              <rect {...band(-0.36, 0.62)} fill="url(#st-band-lane)" filter="url(#st-lanes)" />
              <rect {...band(-0.12, 0.24)} fill="url(#st-band-core)" />
            </g>
          )}
        </svg>
      )}
    </div>
  )
}
