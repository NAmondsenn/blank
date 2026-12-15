import './stars.css'

// Every gradient, filter and shape the star marks, the list icons and the Milky Way draw with, from the Stars mockups.
// Mounted once in App, in a hidden SVG (not display: none, which some browsers would draw nothing from); every other SVG
// on the page points into it by id. The keyframes come with it, from stars.css.

const stops = (list: [number, string, number?][]) =>
  list.map(([offset, colour, opacity]) => <stop key={offset} offset={offset} stopColor={colour} stopOpacity={opacity ?? 1} />)

export function SkyDefs() {
  return (
    <svg className="st-defs" width="0" height="0" aria-hidden="true" focusable="false" style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}>
      <defs>
        {/* the marks on a map */}
        <radialGradient id="st-glow-blue">{stops([[0, '#fff'], [0.12, '#fff'], [0.3, '#cfe0ff', 0.7], [0.6, '#7ea6ff', 0.18], [1, '#7ea6ff', 0]])}</radialGradient>
        <radialGradient id="st-glow-warm">{stops([[0, '#fff'], [0.12, '#fff6dc'], [0.32, '#ffd88a', 0.6], [0.65, '#ffb45a', 0.14], [1, '#ffb45a', 0]])}</radialGradient>
        <radialGradient id="st-giant">{stops([[0, '#ffd9a8'], [0.3, '#ff9a4d'], [0.62, '#e2492b', 0.9], [0.85, '#a8241c', 0.35], [1, '#a8241c', 0]])}</radialGradient>
        <radialGradient id="st-dying">{stops([[0, '#ffc08a'], [0.28, '#ff5a2f'], [0.6, '#c41f22', 0.85], [1, '#7a0f18', 0]])}</radialGradient>
        <radialGradient id="st-nova">{stops([[0, '#fff'], [0.2, '#e6fbff'], [0.45, '#7fe7ff', 0.55], [1, '#7fe7ff', 0]])}</radialGradient>
        <linearGradient id="st-spike-h" x1="0" x2="1" y1="0" y2="0">{stops([[0, '#cfe0ff', 0], [0.5, '#fff'], [1, '#cfe0ff', 0]])}</linearGradient>
        <linearGradient id="st-spike-v" x1="0" x2="0" y1="0" y2="1">{stops([[0, '#cfe0ff', 0], [0.5, '#fff'], [1, '#cfe0ff', 0]])}</linearGradient>

        <filter id="st-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6" /></filter>
        <filter id="st-boil" x="-40%" y="-40%" width="180%" height="180%">
          <feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves={2} seed={4} result="t" />
          <feDisplacementMap in="SourceGraphic" in2="t" scale="7" />
          <feGaussianBlur stdDeviation="0.6" />
        </filter>
        <filter id="st-neb" x="-60%" y="-60%" width="220%" height="220%">
          <feTurbulence type="fractalNoise" baseFrequency="0.022" numOctaves={4} seed={9} result="t" />
          <feDisplacementMap in="SourceGraphic" in2="t" scale="70" xChannelSelector="R" yChannelSelector="G" />
          <feGaussianBlur stdDeviation="4" />
        </filter>
        <filter id="st-neb2" x="-60%" y="-60%" width="220%" height="220%">
          <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves={4} seed={27} result="t" />
          <feDisplacementMap in="SourceGraphic" in2="t" scale="55" xChannelSelector="R" yChannelSelector="G" />
          <feGaussianBlur stdDeviation="3" />
        </filter>
        <filter id="st-dust" x="-60%" y="-60%" width="220%" height="220%">
          <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves={4} seed={15} result="t" />
          <feDisplacementMap in="SourceGraphic" in2="t" scale="40" xChannelSelector="R" yChannelSelector="G" />
          <feGaussianBlur stdDeviation="5" />
        </filter>
        {/* the other constellations, shadowed out while one is in focus */}
        <filter id="st-mute" filterUnits="userSpaceOnUse" x="-300" y="-300" width="2200" height="1600">
          <feColorMatrix type="saturate" values="0" />
        </filter>

        <g id="st-shine">
          <circle r="34" fill="url(#st-glow-blue)" />
          <rect x="-46" y="-0.9" width="92" height="1.8" fill="url(#st-spike-h)" />
          <rect x="-0.9" y="-46" width="1.8" height="92" fill="url(#st-spike-v)" />
          <circle r="3.6" fill="#fff" />
        </g>
        <g id="st-cool">
          <circle r="28" fill="url(#st-glow-warm)" />
          <rect x="-22" y="-0.7" width="44" height="1.4" fill="url(#st-spike-h)" opacity="0.6" />
          <rect x="-0.7" y="-22" width="1.4" height="44" fill="url(#st-spike-v)" opacity="0.6" />
          <circle r="3.2" fill="#fff5e0" />
        </g>
        <g id="st-dust-cloud">
          <circle r="30" fill="#2a1f3a" opacity="0.9" filter="url(#st-dust)" />
          <circle r="6" fill="#ff9a6a" opacity="0.32" filter="url(#st-soft)" />
        </g>

        {/* the small icons for lists and the key */}
        <radialGradient id="st-ig-blue">{stops([[0, '#fff'], [0.25, '#fff'], [0.55, '#cfe0ff', 0.55], [1, '#7ea6ff', 0]])}</radialGradient>
        <radialGradient id="st-ig-warm">{stops([[0, '#fff'], [0.25, '#fff2cf'], [0.55, '#ffd88a', 0.55], [1, '#ffb45a', 0]])}</radialGradient>
        <radialGradient id="st-ig-giant">{stops([[0, '#ffd9a8'], [0.45, '#ff8a3d'], [1, '#d23a22', 0.2]])}</radialGradient>
        <radialGradient id="st-ig-dying">{stops([[0, '#ffb27a'], [0.45, '#f0402a'], [1, '#9c1418', 0.2]])}</radialGradient>
        <symbol id="st-i-shining" viewBox="-13 -13 26 26">
          <circle r="12" fill="url(#st-ig-blue)" />
          <rect x="-12" y="-0.6" width="24" height="1.2" fill="#fff" opacity="0.6" />
          <rect x="-0.6" y="-12" width="1.2" height="24" fill="#fff" opacity="0.6" />
          <circle r="2.4" fill="#fff" />
        </symbol>
        <symbol id="st-i-cooling" viewBox="-13 -13 26 26"><circle r="11" fill="url(#st-ig-warm)" /><circle r="2.3" fill="#fff5e0" /></symbol>
        <symbol id="st-i-giant" viewBox="-13 -13 26 26"><circle r="10" fill="url(#st-ig-giant)" /></symbol>
        <symbol id="st-i-dying" viewBox="-13 -13 26 26">
          <circle r="9" fill="url(#st-ig-dying)" />
          <circle r="12" fill="none" stroke="#ff5a2f" strokeWidth="1" strokeDasharray="2 2.5" />
        </symbol>
        <symbol id="st-i-nova" viewBox="-13 -13 26 26">
          <circle r="10" fill="none" stroke="#bff3ff" strokeWidth="1.4" />
          <circle r="6" fill="#ff4fa8" opacity="0.35" />
          <circle r="2.6" fill="#fff" />
        </symbol>
        <symbol id="st-i-remnant" viewBox="-13 -13 26 26"><circle r="10" fill="#d79ac4" opacity="0.35" /><circle r="6" fill="#9fb4ff" opacity="0.25" /></symbol>
        <symbol id="st-i-new" viewBox="-13 -13 26 26"><circle r="10" fill="#3a2d52" /><circle r="3" fill="#ff9a6a" opacity="0.5" /></symbol>

        {/* the Milky Way: a haze, clouds of light, dark lanes of dust and a brighter core, each across the band */}
        <linearGradient id="st-band-haze" x1="0" x2="0" y1="0" y2="1">
          {stops([[0, '#7f8cff', 0], [0.1, '#7f8cff', 0.02], [0.19, '#8692ff', 0.08], [0.3, '#909cff', 0.13], [0.5, '#a3adff', 0.16], [0.7, '#909cff', 0.13], [0.81, '#8692ff', 0.08], [0.9, '#7f8cff', 0.02], [1, '#7f8cff', 0]])}
        </linearGradient>
        <linearGradient id="st-band" x1="0" x2="0" y1="0" y2="1">
          {stops([[0, '#fff', 0], [0.12, '#fff', 0.35], [0.3, '#fff', 0.8], [0.5, '#fff', 0.95], [0.7, '#fff', 0.8], [0.88, '#fff', 0.35], [1, '#fff', 0]])}
        </linearGradient>
        <linearGradient id="st-band-lane" x1="0" x2="0" y1="0" y2="1">
          {stops([[0, '#fff', 0], [0.3, '#fff', 0.85], [0.55, '#fff', 1], [0.8, '#fff', 0.6], [1, '#fff', 0]])}
        </linearGradient>
        <linearGradient id="st-band-core" x1="0" x2="0" y1="0" y2="1">
          {stops([[0, '#eef0ff', 0], [0.5, '#f4f0ff', 0.16], [1, '#eef0ff', 0]])}
        </linearGradient>
        <filter id="st-milky" x="-20%" y="-50%" width="140%" height="200%">
          <feTurbulence type="fractalNoise" baseFrequency="0.0045 0.013" numOctaves={5} seed={3} result="t" />
          <feColorMatrix in="t" type="matrix" values="0 0 0 0 .62  0 0 0 0 .66  0 0 0 0 1  0 0 0 1.6 -.48" result="c" />
          <feComposite in="c" in2="SourceGraphic" operator="in" result="m" />
          <feGaussianBlur in="m" stdDeviation="2.5" />
        </filter>
        <filter id="st-lanes" x="-20%" y="-50%" width="140%" height="200%">
          <feTurbulence type="fractalNoise" baseFrequency="0.0032 0.024" numOctaves={4} seed={11} result="t" />
          <feColorMatrix in="t" type="matrix" values="0 0 0 0 .01  0 0 0 0 .012  0 0 0 0 .05  0 0 0 3.3 -1.3" result="c" />
          <feComposite in="c" in2="SourceGraphic" operator="in" result="m" />
          <feGaussianBlur in="m" stdDeviation="3.5" />
        </filter>
      </defs>
    </svg>
  )
}
