// Blank's mark in the family's way (Tidal's calendar, Notes' page, GetFlashed's cards): a flat purple square with a white
// spiral notebook, its points bulleted with stars, two lit and one still dim (his pick B6, 18 December). The purple keeps
// clear of Tidal's blue. public/icon.svg, the favicon, is the same drawing.

const LINE = '#d9ccfb'
const PURPLE = '#7041d6'

export function BlankMark({ size = 38 }: { size?: number }) {
  return (
    <svg className="blank-mark" width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" focusable="false">
      <rect width="512" height="512" rx="112" fill={PURPLE} />
      <rect x="112" y="136" width="288" height="270" rx="26" fill="#fff" />
      {[168, 222, 276, 330].map(x => <rect key={x} x={x} y="106" width="16" height="58" rx="8" fill={LINE} />)}
      <path d="M166 188Q170.8 209.2 192 214Q170.8 218.8 166 240Q161.2 218.8 140 214Q161.2 209.2 166 188Z" fill={PURPLE} />
      <rect x="218" y="203" width="170" height="22" rx="11" fill={LINE} />
      <path d="M166 258Q170.8 279.2 192 284Q170.8 288.8 166 310Q161.2 288.8 140 284Q161.2 279.2 166 258Z" fill={PURPLE} />
      <rect x="218" y="273" width="140" height="22" rx="11" fill={LINE} />
      <path d="M166 330Q170.4 349.6 190 354Q170.4 358.4 166 378Q161.6 358.4 142 354Q161.6 349.6 166 330Z" fill="none" stroke={LINE} strokeWidth="6" strokeLinejoin="round" strokeDasharray="10 8" />
      <rect x="218" y="343" width="104" height="22" rx="11" fill={LINE} />
    </svg>
  )
}
