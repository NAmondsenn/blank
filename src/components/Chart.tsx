import { dateShort, pct } from '../lib/format'

// Cold score (first full round) and best full round for each sitting.
export function ScoreChart({ history }: { history: { at: number; cold: number; best: number }[] }) {
  const W = 640, H = 220, L = 36, R = 12, T = 14, B = 28
  if (!history.length) return <div className="chart-empty">Your scores will show here after your first sitting.</div>
  const n = history.length
  const x = (i: number) => (n === 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (n - 1))
  const y = (v: number) => T + (1 - v) * (H - T - B)
  const line = (key: 'cold' | 'best') => history.map((h, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(h[key]).toFixed(1)}`).join(' ')
  const area = `${line('cold')} L${x(n - 1)} ${H - B} L${x(0)} ${H - B} Z`
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Scores over time">
      <defs>
        <linearGradient id="chartFill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--accent)" stopOpacity=".28" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 0.5, 1].map(v => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="chart-grid" />
          <text x={L - 8} y={y(v) + 4} textAnchor="end" className="chart-axis">{pct(v)}</text>
        </g>
      ))}
      {n > 1 && <path d={area} fill="url(#chartFill)" />}
      {n > 1 && <path d={line('best')} className="chart-best" fill="none" />}
      {n > 1 && <path d={line('cold')} className="chart-cold" fill="none" />}
      {history.map((h, i) => (
        <g key={h.at}>
          <circle cx={x(i)} cy={y(h.best)} r="3.5" className="chart-best-dot" />
          <circle cx={x(i)} cy={y(h.cold)} r="5" className="chart-cold-dot" />
          <text x={x(i)} y={H - 8} textAnchor="middle" className="chart-axis">{dateShort(h.at)}</text>
        </g>
      ))}
    </svg>
  )
}
