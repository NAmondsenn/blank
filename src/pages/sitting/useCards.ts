import { useMemo, useState } from 'react'
import { api, errorCount, errorText } from '../../lib/api'
import { CARDS_AT_ONCE, afterPartSend, cardsFailedText, draftsCover, offeredCards, stillMissed, withEdits } from '../../lib/sitting'
import type { CardEdits, Drafts, OfferedCard } from '../../lib/sitting'
import type { Sitting } from './useSitting'

// The cards for GetFlashed, held by the sitting's page so that they stand from a round's result to the finished sitting:
// those the server drafts from the points still missed, what the user changes on them, and what became of sending them.
// They are drafted once, however often they are looked at, until a round misses a point they were not drafted for.

export type Cards = ReturnType<typeof useCards>

export function useCards(s: Sitting) {
  const { topic, subject } = s.data
  const missed = useMemo(() => stillMissed(topic.points, s.rounds), [topic.points, s.rounds])
  const asking = useMemo(() => missed.slice(0, CARDS_AT_ONCE), [missed])
  const [drafts, setDrafts] = useState<Drafts | null>(null)
  const [edits, setEdits] = useState<CardEdits>({})
  const [writing, setWriting] = useState(false)
  const [unwritten, setUnwritten] = useState('')
  const [sending, setSending] = useState(false)
  const [unsent, setUnsent] = useState('')
  const [sent, setSent] = useState('')
  const covered = draftsCover(drafts, asking)
  const list = useMemo(() => (drafts && covered ? withEdits(offeredCards(drafts, asking), edits) : null), [drafts, covered, asking, edits])
  const chosen = list?.filter(c => c.on && c.front.trim() && c.back.trim()) ?? []

  const write = async () => {
    setWriting(true)
    setUnwritten('')
    const asked = asking.map(p => p.id)
    try {
      const made = await api.post<Omit<Drafts, 'asked'>>('/api/cards/drafts', { topicId: topic.id, points: asked })
      setDrafts({ ...made, asked })
      setEdits({})
      setUnsent('')
    } catch (e) { setUnwritten(errorText(e)) } finally { setWriting(false) }
  }
  const send = async () => {
    setSending(true)
    setUnsent('')
    try {
      const r = await api.post<{ sent: number; deck: string }>('/api/cards', { subjectId: subject.id, cards: chosen.map(c => ({ front: c.front, back: c.back })) })
      setSent(`${r.sent} ${r.sent === 1 ? 'card' : 'cards'} sent to your ${r.deck} deck in GetFlashed.`)
    } catch (e) {
      // Cards go in order, so those that reached GetFlashed before it stopped are the first `sent` chosen: untick them.
      const went = Math.min(errorCount(e, 'sent'), chosen.length)
      if (went) setEdits(kept => afterPartSend(kept, chosen.map(c => c.id), went))
      setUnsent(cardsFailedText(chosen.length, errorText(e), went))
    } finally { setSending(false) }
  }
  const edit = (card: OfferedCard, change: CardEdits[string]) => setEdits(kept => ({ ...kept, [card.id]: { ...kept[card.id], ...change } }))

  return {
    missed: missed.length, deck: subject.code, drafts, list, chosen: chosen.length,
    /** No cards for what is missed now, none on their way, and no failure waiting to be tried again. */
    wanted: !covered && !writing && !unwritten,
    writing, unwritten, write, edit, sending, unsent, send, sent,
  }
}
