import type { ReactNode, Ref } from 'react'
import { X } from 'lucide-react'
import { Link } from '../../lib/router'
import { agoText, countdownText, countsText, examSoonText, examText, needYou, needYouText, nextUp, readableColour, skyCounts, stageLabel, verbFor } from '../../lib/sky'
import type { SkyCounts } from '../../lib/sky'
import type { SkyStar, Stage, Subject } from '../../lib/types'
import { StarIcon } from './Star'
import './skycard.css'

// What a picked star, a constellation or the whole sky needs, as the sky's card says it (stars-sky): its words, how it
// stands, and the one thing to do. The parts that read alone, the health bar and the stars that need attention, are here for
// Tonight too. What is marked sky-extra is what a phone's folded sheet leaves out. Each card's heading takes a ref, so
// the page can move keyboard focus to it.

const LIFE: Stage[] = ['shining', 'cooling', 'giant', 'dying', 'nova', 'remnant']
const HEALTH: [Stage, string][] = [
  ['shining', '#cfe0ff'], ['cooling', '#ffd88a'], ['giant', '#ff8a3d'], ['dying', '#f0402a'], ['nova', '#9fe6ff'], ['remnant', '#d79ac4'], ['new', '#3a2d52'],
]
const SHOWN_NEEDS = 5
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** "CSC2032 Algorithm Design and Analysis", and ", removed in Tidal" when Tidal no longer has it. */
export function subjectLine(subject: Subject | undefined): string {
  if (!subject) return ''
  const name = subject.name ? `${subject.code} ${subject.name}` : subject.code
  return subject.gone ? `${name}, removed in Tidal` : name
}

/** A picked star: its stage, its countdown, how it went last time and the one thing to do. */
export function StarCard({ star, subject, now, onClose, headingRef }: {
  star: SkyStar; subject: Subject | undefined; now: number; onClose: () => void; headingRef?: Ref<HTMLHeadingElement>
}) {
  const { stage, lastScore, lastTested } = star.star
  const at = LIFE.indexOf(stage)
  return (
    <div className="sky-body" data-stage={stage}>
      <div className="sky-chiprow">
        <span className="sky-stage"><i aria-hidden="true" />{stageLabel(stage)}</span>
        <button type="button" className="sky-close" aria-label="Close" onClick={onClose}><X size={18} aria-hidden="true" /></button>
      </div>
      <h2 className="sky-name" ref={headingRef} tabIndex={-1} data-long={star.name.length > 28 || undefined}>{star.name}</h2>
      <p className="sky-sub sky-extra">{subjectLine(subject)}</p>
      <p className="sky-countdown">{countdownText(star.star, now)}</p>
      {at >= 0 && (
        <div className="sky-extra" aria-hidden="true">
          <div className="sky-life">{LIFE.map((s, i) => <i key={s} data-on={i === at || undefined} />)}</div>
          <div className="sky-life-ends"><span>Shining</span><span>Supernova</span></div>
        </div>
      )}
      <dl className="sky-stats sky-extra">
        <div><dt>last score</dt><dd>{lastScore ? `${lastScore.got} of ${lastScore.total}` : 'None yet'}</dd></div>
        <div><dt>last tested</dt><dd>{lastTested ? cap(agoText(lastTested, now)) : 'Never'}</dd></div>
        <div><dt>points</dt><dd>{star.pointCount}</dd></div>
        <div><dt>rounds so far</dt><dd>{star.rounds}</dd></div>
      </dl>
      <Link className="pill sky-go" to={`/sit/${star.id}`}>{verbFor(stage)}</Link>
      <Link className="sky-open" to={`/topic/${star.id}`}>Open the topic</Link>
    </div>
  )
}

/** A constellation brought forward: its next exam, its health, the stars in it that need attention and the one to do. */
export function ConstellationCard({ subject, stars, now, onPick, headingRef }: {
  subject: Subject; stars: SkyStar[]; now: number; onPick: (id: number) => void; headingRef?: Ref<HTMLHeadingElement>
}) {
  const counts = skyCounts(stars)
  const next = nextUp(stars, [subject], now)?.star
  return (
    <div className="sky-body">
      <h2 className="sky-code" ref={headingRef} tabIndex={-1} style={{ color: readableColour(subject.colour) }}>{subject.code}</h2>
      {subject.name && <p className="sky-code-name">{subject.name}</p>}
      <p className="sky-exam sky-extra">{subject.gone ? 'Removed in Tidal. Its stars stay in your sky.' : examText(subject.examDate, now)}</p>
      {stars.length > 0 && <Health counts={counts} className="sky-extra" />}
      <p className="sky-counts">{stars.length ? countsText(counts) : 'No stars here yet'}</p>
      {stars.length > 0 && <NeedYou stars={needYou(stars)} now={now} onPick={onPick} calm="Nothing here needs you tonight." className="sky-extra" />}
      {stars.length === 0 && !subject.gone && <Link className="pill sky-go" to={`/new?subject=${subject.id}`}>Light the first one</Link>}
      {next && <Link className="pill sky-go" to={`/sit/${next.id}`}>{verbFor(next.star.stage, next.name)}</Link>}
    </div>
  )
}

/** Nothing picked: the whole sky's health, what needs attention across it and the one to do, with the exam that puts it
 * first if one does. */
export function SkyCard({ stars, subjects, now, onPick, headingRef }: {
  stars: SkyStar[]; subjects: Subject[]; now: number; onPick: (id: number) => void; headingRef?: Ref<HTMLHeadingElement>
}) {
  const counts = skyCounts(stars)
  const { star: next, exam } = nextUp(stars, subjects, now) ?? {}
  return (
    <div className="sky-body">
      <h2 className="sky-all" ref={headingRef} tabIndex={-1}>All constellations</h2>
      <Health counts={counts} className="sky-extra" />
      <p className="sky-counts">{countsText(counts)}</p>
      <NeedYou stars={needYou(stars)} now={now} onPick={onPick} calm="Nothing needs you tonight." className="sky-extra" />
      {exam && <p className="sky-why" id="sky-why">{examSoonText(exam)}</p>}
      {next && <Link className="pill sky-go" to={`/sit/${next.id}`} aria-describedby={exam ? 'sky-why' : undefined}>{verbFor(next.star.stage, next.name)}</Link>}
    </div>
  )
}

/** A constellation's stars as one bar, a stretch for each stage in its colour. Its words are the counts beside it. */
export function Health({ counts, className }: { counts: SkyCounts; className?: string }) {
  return (
    <div className={className ? `sky-health ${className}` : 'sky-health'} aria-hidden="true">
      {HEALTH.filter(([stage]) => counts.byStage[stage] > 0).map(([stage, colour]) => (
        <i key={stage} style={{ flex: counts.byStage[stage], background: colour }} />
      ))}
    </div>
  )
}

/** The stars that need attention, most urgent first, each a button that picks it; or a calm line when none do. */
export function NeedYou({ stars, now, onPick, calm, className }: {
  stars: SkyStar[]; now: number; onPick: (id: number) => void; calm: string; className?: string
}) {
  const extra = className ? ` ${className}` : ''
  if (!stars.length) return <p className={`sky-calm${extra}`}>{calm}</p>
  return (
    <div className={`sky-need${extra}`}>
      <h3>{needYouText(stars.length)}</h3>
      <ul>
        {stars.slice(0, SHOWN_NEEDS).map(s => (
          <li key={s.id}>
            <StarRow star={s} onPick={onPick} line={cap(countdownText(s.star, now, { short: true }))} />
          </li>
        ))}
      </ul>
      {stars.length > SHOWN_NEEDS && <p className="sky-calm">{stars.length - SHOWN_NEEDS} more on the map</p>}
    </div>
  )
}

/** One star as a row of a list: its icon, its name with a line under it, and on the right a word or two (a countdown,
 * its stage). A link when it has somewhere to go (Tonight's list opens the sky on it, Topics its own page), else a button
 * that picks it. */
export function StarRow({ star, to, onPick, line, aside, size = 26 }: {
  star: SkyStar; to?: string; onPick?: (id: number) => void; line?: string; aside?: ReactNode; size?: number
}) {
  const body = (
    <>
      <StarIcon stage={star.star.stage} fade={star.star.fade} size={size} />
      <span>
        <b>{star.name}</b>
        {line && <small>{line}</small>}
      </span>
      {aside && <span className="sky-row-aside">{aside}</span>}
    </>
  )
  const look = { className: 'sky-row', 'data-stage': star.star.stage, 'data-aside': aside ? '' : undefined }
  if (to) return <Link {...look} to={to}>{body}</Link>
  return <button type="button" {...look} onClick={() => onPick?.(star.id)}>{body}</button>
}
