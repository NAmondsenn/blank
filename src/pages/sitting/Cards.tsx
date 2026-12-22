import { useMemo, useState } from 'react'
import { Check, Send } from 'lucide-react'
import { api, errorCount, errorText } from '../../lib/api'
import { CARDS_AT_ONCE, TOO_MANY_CARDS, afterPartSend, canChooseCard, cardsFailedText, offeredCards, stillMissed, withEdits } from '../../lib/sitting'
import type { CardEdits, OfferedCard } from '../../lib/sitting'
import type { Sitting } from './useSitting'

// The points still missed, offered as GetFlashed cards (as before): drafts with the heading and the opening words as the
// cue and the whole point on the back, each editable and each left out with its box, sent in one go to the subject's
// deck. What the user changes, and what has gone, is kept by the sitting's page, so it stands from a round's result to
// the finished sitting; once sent, the sitting says so wherever it is offered. Up to CARDS_AT_ONCE go at once (the server's cap): past
// it the first are chosen, a plain line says so, and no further box can be ticked.
export type CardsState = { sent: string | null; onSent: (said: string) => void; edits: CardEdits; onEdits: (change: (edits: CardEdits) => CardEdits) => void }

export function CardsOffer({ s, sent, onSent, edits, onEdits }: { s: Sitting } & CardsState) {
  const missed = useMemo(() => stillMissed(s.data.topic.points, s.rounds), [s.data.topic.points, s.rounds])
  const cards = useMemo(() => withEdits(offeredCards(missed), edits), [missed, edits])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const code = s.data.subject.code
  const chosen = cards.filter(c => c.on && c.front.trim() && c.back.trim())
  const ticked = cards.filter(c => c.on).length

  if (sent) return <p className="sit-sent" role="status"><Check size={16} aria-hidden="true" /> {sent}</p>
  if (!missed.length) return null
  const send = async () => {
    setBusy(true)
    setError('')
    try {
      const r = await api.post<{ sent: number; deck: string }>('/api/cards', { subjectId: s.data.subject.id, cards: chosen.map(c => ({ front: c.front, back: c.back })) })
      onSent(`${r.sent} ${r.sent === 1 ? 'card' : 'cards'} sent to your ${r.deck} deck in GetFlashed.`)
    } catch (e) {
      // Cards go in order, so those that reached GetFlashed before it stopped are the first `sent` chosen: untick them.
      const went = Math.min(errorCount(e, 'sent'), chosen.length)
      if (went) onEdits(kept => afterPartSend(kept, chosen.map(c => c.id), went))
      setError(cardsFailedText(chosen.length, errorText(e), went))
    } finally { setBusy(false) }
  }
  const edit = (card: OfferedCard, change: CardEdits[string]) => onEdits(kept => ({ ...kept, [card.id]: { ...kept[card.id], ...change } }))

  if (!open) {
    return (
      <button type="button" className="sit-cards-offer" onClick={() => setOpen(true)}>
        <Send size={16} aria-hidden="true" /> Turn {missed.length} missed {missed.length === 1 ? 'point' : 'points'} into GetFlashed cards
      </button>
    )
  }
  return (
    <section className="sit-cards" aria-labelledby="sit-cards-title">
      <h3 id="sit-cards-title">Cards for GetFlashed</h3>
      <p className="sit-cards-say">Edit them if you like. They go to your {code} deck.</p>
      {missed.length > CARDS_AT_ONCE && <p className="sit-cards-say">{TOO_MANY_CARDS} The first {CARDS_AT_ONCE} are chosen.</p>}
      <ul>
        {cards.map((c, i) => (
          <li key={c.id} data-off={!c.on || undefined}>
            <label className="sit-cards-tick">
              <input type="checkbox" checked={c.on} disabled={!c.on && !canChooseCard(ticked)} aria-label={`Send card ${i + 1}`} onChange={e => edit(c, { on: e.target.checked })} />
            </label>
            <div className="sit-cards-fields">
              <textarea rows={2} value={c.front} aria-label={`Card ${i + 1}, front`} onChange={e => edit(c, { front: e.target.value })} />
              <textarea rows={2} value={c.back} aria-label={`Card ${i + 1}, back`} onChange={e => edit(c, { back: e.target.value })} />
            </div>
          </li>
        ))}
      </ul>
      {error && <p className="sit-error" role="alert">{error}</p>}
      <div className="sit-cards-go">
        <button type="button" className="pill-glass" onClick={() => setOpen(false)}>Not now</button>
        <button type="button" className="pill" disabled={!chosen.length || busy} onClick={send}>{busy ? 'Sending…' : `Send ${chosen.length} ${chosen.length === 1 ? 'card' : 'cards'}`}</button>
      </div>
    </section>
  )
}
