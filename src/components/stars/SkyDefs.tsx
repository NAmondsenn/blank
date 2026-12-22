import { sparkle } from '../../lib/sky'
import './stars.css'

// Every shape and gradient the star marks and the list icons draw with, in look A: flat
// four-point sparkles, flat discs with hard edges, dashed and dotted rings, and nothing blurred, turbulent or glowing.
// Mounted once in App, in a hidden SVG (not display: none, which some browsers would draw nothing from); every other SVG
// on the page points into it by id. The keyframes come with it, from stars.css.

const stops = (list: [number, string, number?][]) =>
  list.map(([offset, colour, opacity], i) => <stop key={i} offset={offset} stopColor={colour} stopOpacity={opacity ?? 1} />)

/** A flat disc: `inner` out to r1 of the radius, then `outer` out to r2, then nothing. Hard stops, so no glow. */
const disc = (inner: string, r1: number, outer: string, r2: number) =>
  stops([[0, inner], [r1, inner], [r1, outer], [r2, outer], [r2, outer, 0], [1, outer, 0]])

export function SkyDefs() {
  return (
    <svg className="st-defs" width="0" height="0" aria-hidden="true" focusable="false" style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}>
      <defs>
        {/* the marks on a map */}
        <radialGradient id="st-giant">{disc('#ffc285', 0.36, '#ff8a3d', 0.74)}</radialGradient>
        <radialGradient id="st-dying">{disc('#ffa27a', 0.28, '#f2452f', 0.62)}</radialGradient>
        <radialGradient id="st-nova">{disc('#ffffff', 0.36, '#7fe7ff', 0.74)}</radialGradient>

        <g id="st-shine">
          <circle r="23" fill="#9db8ff" opacity="0.13" />
          <path d={sparkle(11, 0.3)} transform="rotate(45)" fill="#cfe0ff" opacity="0.75" />
          <path d={sparkle(20, 0.22)} fill="#f6f8ff" />
        </g>
        <g id="st-cool">
          <circle r="16" fill="#ffc35a" opacity="0.13" />
          <path d={sparkle(14, 0.26)} fill="#ffd77a" />
        </g>
        <g id="st-dust-cloud">
          <circle r="8" fill="#141638" stroke="#a69bd6" strokeWidth="1.5" strokeDasharray="2.6 3" />
          <path d={sparkle(5.2, 0.3)} fill="#c9c1ee" />
        </g>

        {/* the small icons for lists and the key */}
        <symbol id="st-i-shining" viewBox="-13 -13 26 26"><path d={sparkle(12.5, 0.24)} fill="#f6f8ff" /></symbol>
        <symbol id="st-i-cooling" viewBox="-13 -13 26 26"><path d={sparkle(10.5, 0.28)} fill="#ffd77a" /></symbol>
        <symbol id="st-i-giant" viewBox="-13 -13 26 26"><circle r="10" fill="#ff8a3d" /><circle r="4.6" fill="#ffc285" /></symbol>
        <symbol id="st-i-dying" viewBox="-13 -13 26 26">
          <circle r="7.5" fill="#f2452f" />
          <circle r="3.4" fill="#ffa27a" />
          <circle r="11.4" fill="none" stroke="#ff6a45" strokeWidth="1.2" strokeDasharray="2 2.4" />
        </symbol>
        <symbol id="st-i-nova" viewBox="-13 -13 26 26">
          <circle r="11" fill="none" stroke="#7fe7ff" strokeWidth="1.5" strokeDasharray="2.4 2.6" />
          <circle r="6.5" fill="#7fe7ff" />
          <circle r="3" fill="#fff" />
        </symbol>
        <symbol id="st-i-remnant" viewBox="-13 -13 26 26"><circle r="10" fill="none" stroke="#e7a6d2" strokeWidth="1.5" strokeDasharray="2 3" /></symbol>
        <symbol id="st-i-new" viewBox="-13 -13 26 26"><circle r="8" fill="none" stroke="#a69bd6" strokeWidth="1.4" strokeDasharray="2.2 2.6" /><path d={sparkle(4.8, 0.3)} fill="#c9c1ee" /></symbol>
      </defs>
    </svg>
  )
}
