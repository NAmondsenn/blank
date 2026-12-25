import { useEffect, useRef, useState } from 'react'
import { Check, Send } from 'lucide-react'
import { offerText } from '../../lib/sitting'
import { StarIcon } from '../../components/stars/Star'
import type { Cards } from './useCards'

// The points still missed, offered as cards for GetFlashed. Pressed, the offer opens and the cards are drafted (useCards):
// questions written by the account's own AI, or with no key the start of each line to finish. Each can be edited, or left
// out with its box, and nothing goes to the subject's deck until it is sent. Once sent, the sitting says so wherever it is
// offered.

export function CardsOffer({ cards }: { cards: Cards }) {
  const { list, drafts, wanted, write, writing, unwritten, sending, unsent, sent } = cards
  const [open, setOpen] = useState(false)
  const [closed, setClosed] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const ready = list != null && !writing
  // Open, it has cards for what is missed now: drafted as it opens, unless those from earlier in the sitting do.
  useEffect(() => {
    if (open && wanted) write()
  }, [open, wanted, write])
  const toTitle = () => title.current?.focus({ preventScroll: true })
  useEffect(() => {
    if (open) toTitle()
  }, [open])
  // The offer is at the foot of the page, so its cards are brought up under the bar once they are there, unless the user
  // has gone on to something else meanwhile.
  useEffect(() => {
    if (!open || !ready || document.activeElement !== title.current) return
    const quick = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    panel.current?.scrollIntoView({ block: 'start', behavior: quick ? 'auto' : 'smooth' })
  }, [open, ready])
  const again = () => {
    toTitle()
    write()
  }
  const close = () => {
    setOpen(false)
    setClosed(true)
  }

  if (sent) return <p className="sit-sent" role="status"><Check size={16} aria-hidden="true" /> {sent}</p>
  if (!cards.missed) return null
  if (!open) {
    return (
      <button type="button" className="sit-cards-offer" autoFocus={closed} onClick={() => setOpen(true)}>
        <Send size={16} aria-hidden="true" /> {offerText(cards.missed)}
      </button>
    )
  }
  return (
    <section className="sit-cards" aria-labelledby="sit-cards-title" ref={panel}>
      <h3 id="sit-cards-title" ref={title} tabIndex={-1}>Cards for GetFlashed</h3>
      {ready && drafts ? (
        <>
          <p className="sit-cards-say">
            {drafts.by === 'ai' ? 'Written by AI, so check them first.' : drafts.said} They go to your {cards.deck} deck.
            {drafts.again && <> <button type="button" className="sit-link" onClick={again}>Ask the AI again</button></>}
          </p>
          <ul>
            {list.map((c, i) => (
              <li key={c.id} data-off={!c.on || undefined}>
                <label className="sit-cards-tick">
                  <input type="checkbox" checked={c.on} aria-label={`Send card ${i + 1}`} onChange={e => cards.edit(c, { on: e.target.checked })} />
                </label>
                <div className="sit-cards-card">
                  <textarea rows={2} value={c.front} aria-label={`Card ${i + 1}, front`} onChange={e => cards.edit(c, { front: e.target.value })} />
                  <textarea rows={2} value={c.back} aria-label={`Card ${i + 1}, back`} onChange={e => cards.edit(c, { back: e.target.value })} />
                </div>
              </li>
            ))}
          </ul>
          {unsent && <p className="sit-error" role="alert">{unsent}</p>}
        </>
      ) : unwritten ? (
        <p className="sit-error" role="alert">{unwritten}</p>
      ) : (
        <p className="sit-cards-writing" role="status"><span className="st-tw" aria-hidden="true"><StarIcon stage="shining" size={20} /></span> Writing your cards…</p>
      )}
      <div className="sit-cards-go">
        <button type="button" className="pill-glass" onClick={close}>Not now</button>
        {unwritten && !writing && <button type="button" className="pill" onClick={again}>Try again</button>}
        {ready && (
          <button type="button" className="pill" disabled={!cards.chosen || sending} onClick={cards.send}>
            {sending ? 'Sending…' : `Send ${cards.chosen} ${cards.chosen === 1 ? 'card' : 'cards'}`}
          </button>
        )}
      </div>
    </section>
  )
}
