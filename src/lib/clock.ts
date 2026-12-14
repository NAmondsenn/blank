import { useCallback, useEffect, useRef, useState } from 'react'

const IDLE_ASK_MS = 25 * 60_000

/**
 * The study clock for a sitting: it runs from start to stop, nothing else ends it. If nobody has touched the page for a
 * long while (and no paper or reading countdown is on screen), it asks "Still revising?"; answering "I'd stopped" takes
 * the idle stretch back off. Live, this mirrors the account's Tidal timer.
 */
export function useStudyClock() {
  const [startedAt] = useState(() => Date.now())
  const [now, setNow] = useState(Date.now())
  const [deducted, setDeducted] = useState(0)
  const [asking, setAsking] = useState<number | null>(null)
  const lastActive = useRef(Date.now())
  const away = useRef(false)
  const stopped = useRef<number | null>(null)

  useEffect(() => {
    const touch = () => { lastActive.current = Date.now() }
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const
    events.forEach(e => window.addEventListener(e, touch, { passive: true }))
    const tick = setInterval(() => {
      const t = Date.now()
      setNow(t)
      if (!away.current && asking == null && t - lastActive.current > IDLE_ASK_MS) setAsking(lastActive.current)
    }, 1000)
    return () => { events.forEach(e => window.removeEventListener(e, touch)); clearInterval(tick) }
  }, [asking])

  const end = stopped.current ?? now
  const seconds = Math.max(0, Math.floor((end - startedAt - deducted) / 1000))

  return {
    seconds,
    asking,
    setAway: useCallback((v: boolean) => { away.current = v; lastActive.current = Date.now() }, []),
    stillHere: useCallback(() => { lastActive.current = Date.now(); setAsking(null) }, []),
    stoppedEarlier: useCallback(() => {
      setAsking(at => { if (at) setDeducted(d => d + (Date.now() - at)); return null })
      lastActive.current = Date.now()
    }, []),
    stop: useCallback(() => { stopped.current = Date.now(); return Math.max(0, Math.floor((Date.now() - startedAt - deducted) / 1000)) }, [startedAt, deducted]),
  }
}
