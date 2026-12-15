import type { CSSProperties } from 'react'
import { Link } from '../../lib/router'
import type { FigureText } from '../../lib/tonight'
import './figure.css'

// One of Tonight's figures, as his note 4 has them: the label ("Next exam"), the big text ("30 days"), a hairline, then
// a title, a time and the details. Each part sits in a row it shares with the figures beside it (a subgrid of .figs),
// so all four line up whatever their words; with no time, the details move up into its row. A figure with somewhere to
// go is a link. With nothing to count yet it says what to do, its big text quiet.

export function Figure({ figure, to, colour }: { figure: FigureText; to?: string; colour?: string }) {
  const look = {
    className: 'fig',
    style: colour ? ({ '--fig-c': colour } as CSSProperties) : undefined,
    'data-empty': figure.empty || undefined,
    'data-tone': colour ? '' : undefined,
  }
  const body = (
    <>
      <span className="fig-label">{figure.label}</span>
      <span className="fig-value">{figure.value}</span>
      <span className="fig-title">{figure.title}</span>
      {figure.time && <span className="fig-time">{figure.time}</span>}
      <span className="fig-detail" data-up={figure.time ? undefined : ''}>{figure.detail}</span>
    </>
  )
  return to ? <Link {...look} to={to}>{body}</Link> : <div {...look}>{body}</div>
}
