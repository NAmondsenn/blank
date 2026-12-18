import type { Ref } from 'react'
import { Link } from '../../lib/router'
import { goalLine, healWords } from '../../lib/sitting'
import { HealLine, Onwards, RoundChips } from '../../components/stars/HealMoment'
import { StarMark } from '../../components/stars/Star'
import { CardsOffer } from './Cards'
import type { Sitting } from './useSitting'

// The finished sitting, behind the heal moment and what stays once it is closed: the star as it is now, the same words,
// the rounds, how go until went, the points still missed for GetFlashed, and the way on (or to the topic).
export function Done({ s, now, headingRef, sent, onSent }: {
  s: Sitting; now: number; headingRef: Ref<HTMLHeadingElement>; sent: string | null; onSent: (said: string) => void
}) {
  const end = s.end
  if (!end) return null
  const words = healWords(end, now)
  const goal = goalLine(end.rounds, s.target)
  const { topic } = s.data
  return (
    <main className="sit-main sit-done" data-stage={words.stage}>
      <div className="sit-done-star" aria-hidden="true">
        <svg viewBox="-64 -64 128 128" focusable="false">
          <StarMark stage={end.after.stage} x={0} y={0} life={end.after.life} fade={end.after.fade} seed={topic.id} />
        </svg>
      </div>
      <p className="hl-tag"><i aria-hidden="true" />{words.tag}</p>
      <h2 className="sit-done-title" ref={headingRef} tabIndex={-1}><b>{topic.name}</b> {words.rest}</h2>
      <p className="sit-said"><HealLine words={words} /></p>
      <RoundChips rounds={end.rounds} seconds={end.seconds} counted={end.tidal === 'counted'} />
      {goal && <p className="sit-said sit-done-goal">{goal}</p>}
      <CardsOffer s={s} sent={sent} onSent={onSent} />
      <div className="sit-done-go">
        <Onwards next={end.next} backHref={s.backHref} now={now} />
        <Link className="hl-back" to={`/topic/${topic.id}`} replace>Open the topic</Link>
      </div>
    </main>
  )
}
