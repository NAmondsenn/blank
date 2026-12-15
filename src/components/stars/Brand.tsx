// Blank's mark in the family's way (Tidal's and Notes' icons): a solid rounded square with one flat white object, here a
// deep indigo square with a white four-point star. public/icon.svg, the favicon, is the same drawing.

export function BlankMark({ size = 38 }: { size?: number }) {
  return (
    <svg className="blank-mark" width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" focusable="false">
      <rect width="512" height="512" rx="112" fill="#3730a3" />
      <path d="M256 104Q284 228 408 256Q284 284 256 408Q228 284 104 256Q228 228 256 104Z" fill="#fff" />
    </svg>
  )
}
