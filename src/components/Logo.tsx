/** The first preview's mark, still on the sign-in page until it is rebuilt. */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true">
      <rect width="512" height="512" rx="112" fill="var(--accent)" />
      <path d="M154 104 H322 L380 162 V386 A22 22 0 0 1 358 408 H154 A22 22 0 0 1 132 386 V126 A22 22 0 0 1 154 104 Z" fill="#fff" />
      <path d="M322 104 V140 A22 22 0 0 0 344 162 H380 Z" fill="#ffd3c4" />
      <rect x="172" y="186" width="120" height="20" rx="10" fill="#ffd3c4" opacity=".55" />
      <rect x="172" y="226" width="168" height="20" rx="10" fill="#ffd3c4" opacity=".55" />
      <rect x="172" y="270" width="168" height="20" rx="10" fill="var(--accent)" />
      <rect x="172" y="310" width="140" height="20" rx="10" fill="var(--accent)" />
      <rect x="172" y="350" width="88" height="20" rx="10" fill="#b8432a" />
      <rect x="268" y="346" width="6" height="28" rx="3" fill="#b8432a" />
    </svg>
  )
}

/** Blank's mark in the Stars world (stars-home): a shining star on a night-blue square. */
export function BlankMark({ size = 38 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="15" fill="#141845" />
      <circle cx="32" cy="32" r="16" fill="url(#st-ig-blue)" />
      <rect x="10" y="31.2" width="44" height="1.6" rx="0.8" fill="#fff" opacity="0.75" />
      <rect x="31.2" y="10" width="1.6" height="44" rx="0.8" fill="#fff" opacity="0.75" />
      <circle cx="32" cy="32" r="4.5" fill="#fff" />
    </svg>
  )
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <BlankMark size={30} />
      <span>Blank</span>
    </span>
  )
}
