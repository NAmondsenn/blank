import { useEffect, useRef, useState } from 'react'
import { bestFull, firstReached, marksSpoken, marksText, missedIn, percentOf, reached, resultLine, roundLabel, scoreStage } from '../../lib/sitting'
import type { RoundDone } from '../../lib/types'
import { RoundChips } from '../../components/stars/HealMoment'
import { CardsOffer } from './Cards'
import type { CardsState } from './Cards'
import { GoUntil, LitStar, Switch } from './Controls'
import type { Sitting } from './useSitting'

// Step 5, the round's result: the score (in the colour of the stage a full round at it leaves the star in), what it
// means, how far to the go until target, the rounds so far, and the next steps: go again, with hints (when there are
// any), on the missed points, through the material first or until a target if the user likes, or finish. Once the target is
// reached, finishing comes first. The points still missed can go to GetFlashed.

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The score counting up to its value, as it answers "Score this round"; at once with reduced motion. */
function useCountUp(to: number) {
  const [v, setV] = useState(() => (reduced() ? to : 0))
  useEffect(() => {
    if (reduced()) {
      setV(to)
      return
    }
    let raf = 0
    const t0 = performance.now()
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 700)
      setV(Math.round(to * (1 - Math.pow(1 - k, 3))))
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [to])
  return v
}

export function ResultStep({ s, cards }: { s: Sitting; cards: CardsState }) {
  const { rounds, last, target } = s
  const [look, setLook] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  const score = last && last.total ? last.got / last.total : 0
  const shown = useCountUp(percentOf(score))
  if (!last) return null
  const missed = missedIn(last)
  const done = reached(rounds, target)
  const again = (kind: RoundDone['kind']) => s.nextRound(kind, look)
  const said = last.kind === 'missed' ? `${marksSpoken(last.got)} of ${last.total}` : `${percentOf(score)}%${last.kind === 'hints' ? ' with hints' : ''}`
  return (
    <main className="sit-main sit-result">
      <h2 className="sit-round" ref={heading} tabIndex={-1}>{roundLabel(last.kind, last.n)}<span className="sr-only">: {said}</span></h2>
      <p className="sit-score" data-stage={last.kind === 'hints' ? undefined : scoreStage(score)} data-hints={last.kind === 'hints' || undefined} aria-hidden="true">
        {last.kind === 'missed' ? <>{marksText(last.got)}<small> of {last.total}</small></> : <>{shown}<small className="sit-pct">percent</small></>}
      </p>
      <p className="sit-said">{resultLine(last, rounds, target, missed.length)}</p>
      {target != null && <Goal rounds={rounds} target={target} />}
      <RoundChips rounds={rounds} />
      <div className="sit-next">
        {done
          ? <button type="button" className="pill sit-next-go" onClick={s.finish}>Finish</button>
          : <button type="button" className="pill sit-next-go" onClick={() => again('full')}>Go again</button>}
        <div className="sit-next-more">
          {done && <button type="button" className="pill-glass" onClick={() => again('full')}>Go again</button>}
          {s.hasHints && <button type="button" className="pill-glass" onClick={() => again('hints')}>Go again with hints</button>}
          {missed.length > 0 && <button type="button" className="pill-glass" onClick={() => again('missed')}>Go again on the {missed.length} missed</button>}
        </div>
        <Switch label="Look at it again first" on={look} onChange={setLook} />
        <GoUntil value={target} onChange={s.setTarget} />
        {!done && <button type="button" className="sit-finish" onClick={s.finish}>Finish</button>}
      </div>
      <CardsOffer s={s} {...cards} />
    </main>
  )
}

/** How far to the go until target: the best full round so far, and the target's star, lit once a full round reaches it. */
function Goal({ rounds, target }: { rounds: RoundDone[]; target: number }) {
  const best = bestFull(rounds)
  const done = reached(rounds, target)
  const now = firstReached(rounds, target)
  const words = best == null ? 'No full round yet' : done ? 'Reached' : `Best full round ${percentOf(best)}%`
  return (
    <div className="sit-goal" data-done={done || undefined} data-now={now || undefined}>
      <p className="sit-goal-words"><span>Go until {target}%</span><span>{words}</span></p>
      <div className="sit-goal-track" aria-hidden="true">
        <i style={{ width: `${Math.min(100, (best ?? 0) * 100)}%` }} />
        <span style={{ left: `${target}%` }}><LitStar mark={done ? 1 : 0} size={30} /></span>
      </div>
    </div>
  )
}
