import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent } from 'react'
import { ArrowLeft } from 'lucide-react'
import { ApiError, api, errorText } from '../lib/api'
import { useScrollFade, useSize } from '../lib/hooks'
import { byMark, goneText, lookBackWords, roundWords, wrote } from '../lib/look-back'
import { Link } from '../lib/router'
import { readableColour } from '../lib/sky'
import { UNKNOWN_COLOUR, missedPointText } from '../lib/topic'
import type { LookBackData, Point, RoundBack } from '../lib/types'
import { subjectLine } from '../components/stars/SkyCard'
import { Attempt } from './sitting/Attempt'
import { LitStar } from './sitting/Controls'
import './topic.css'
import './sitting.css'
import './look-back.css'

// A past sitting, opened from its row on the topic's page: one round at a time, what was written in it beside its points,
// the missed ones first. A sitting of several rounds has a chip for each.

export function LookBackPage({ id }: { id: number }) {
  const [data, setData] = useState<LookBackData | null>(null)
  const [error, setError] = useState('')
  const [gone, setGone] = useState(false)

  const load = useCallback(() => {
    setError('')
    api.get<LookBackData>(`/api/sittings/${id}`)
      .then(setData)
      .catch(e => {
        // A 400 is an address with no number in it.
        if (e instanceof ApiError && (e.status === 404 || e.status === 400)) setGone(true)
        else setError(errorText(e))
      })
  }, [id])
  useEffect(load, [load])

  if (gone) {
    return (
      <main className="topic topic-alone">
        <h1>This sitting isn't here</h1>
        <p>Its topic may have been deleted, or the link is wrong.</p>
        <Link className="pill" to="/topics">Open your topics</Link>
      </main>
    )
  }
  if (!data) {
    return (
      <main className="topic topic-alone" aria-busy={!error}>
        {error ? (
          <>
            <h1>The sitting didn't open</h1>
            <p role="alert">{error}</p>
            <button type="button" className="pill-glass" onClick={load}>Try again</button>
          </>
        ) : <p className="topic-loading">Opening the sitting…</p>}
      </main>
    )
  }
  return <LookBack data={data} />
}

function LookBack({ data: { sitting, topic, subject } }: { data: LookBackData }) {
  const [n, setN] = useState(sitting.rounds[0].n)
  const round = sitting.rounds.find(r => r.n === n) ?? sitting.rounds[0]
  const words = lookBackWords(sitting)
  // The writing's own height, for the sheet to keep its end in view beside a longer list of points.
  const wroteRef = useRef<HTMLDivElement>(null)
  const size = useSize(wroteRef)
  const colour = subject?.colour ?? UNKNOWN_COLOUR
  return (
    <main className="topic look" style={{ '--c': colour } as CSSProperties}>
      <Link className="pill-glass topic-back look-back" to={`/topic/${topic.id}`}><ArrowLeft size={18} aria-hidden="true" /><span>{topic.name}</span></Link>
      <header className="look-head">
        {subject && <p className="topic-con" style={{ color: readableColour(colour) }}><i aria-hidden="true" />{subjectLine(subject)}</p>}
        <h1>{words.when}</h1>
        <p className="topic-facts">{words.facts}</p>
      </header>
      {sitting.rounds.length > 1 && <Rounds rounds={sitting.rounds} shown={round} onShow={setN} />}
      <div className="look-round">
        <div className="look-wrote" ref={wroteRef} style={{ '--wrote': `${size?.h ?? 0}px` } as CSSProperties}>
          <Attempt key={round.n} title="What you wrote" {...wrote(round)} />
        </div>
        <Points round={round} points={topic.points} />
      </div>
    </main>
  )
}

/** A chip for each round. On a phone they are one row that scrolls sideways, and one tapped at its edge comes into view. */
function Rounds({ rounds, shown, onShow }: { rounds: RoundBack[]; shown: RoundBack; onShow: (n: number) => void }) {
  const rowRef = useRef<HTMLDivElement>(null)
  const fade = useScrollFade(rowRef)
  return (
    <div className="look-rounds" role="group" aria-label="Rounds" ref={rowRef} data-fade={fade}>
      {rounds.map(r => {
        const { name, short, spoken } = roundWords(r)
        const show = (e: MouseEvent<HTMLButtonElement>) => {
          onShow(r.n)
          e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        }
        return (
          <button key={r.n} type="button" className="sit-chip" aria-pressed={r === shown} onClick={show}>
            <span aria-hidden="true">{name} <b>{short}</b></span>
            <span className="sr-only">{name}, {spoken}</span>
          </button>
        )
      })}
    </div>
  )
}

/** The round's score and its points, the missed first. */
function Points({ round, points }: { round: RoundBack; points: Point[] }) {
  const { score, spoken, note } = roundWords(round)
  const { groups, gone } = byMark(points, round.results)
  return (
    <section className="look-points" aria-labelledby="look-score">
      <h2 id="look-score"><span aria-hidden="true">{score}</span><span className="sr-only">{spoken}</span></h2>
      {note && <p className="look-note">{note}</p>}
      {groups.map(g => (
        <section key={g.title} className="look-group" data-mark={g.mark}>
          <h3>{g.title} <span>{g.points.length}</span></h3>
          <ul>
            {g.points.map(p => <li key={p.id}><LitStar mark={g.mark} size={28} /><span>{missedPointText(p)}</span></li>)}
          </ul>
        </section>
      ))}
      {gone > 0 && <p className="look-note look-gone">{goneText(gone)}</p>}
    </section>
  )
}
