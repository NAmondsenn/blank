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

export function Wordmark() {
  return (
    <span className="wordmark">
      <Mark size={30} />
      <span>Blank</span>
    </span>
  )
}
