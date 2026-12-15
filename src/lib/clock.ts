import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'

const IDLE_ASK_MS = 25 * 60_000

/**
 * The study clock for a sitting: it runs from start to stop, nothing else ends it. If nobody has touched the page for a
 * long while (and the read step or paper writing isn't on screen), it asks "Still revising?"; answering "I'd stopped"
 * takes the idle stretch back off. Live, this mirrors the account's Tidal timer. A sitting carried on (ruling R23) starts
 * the clock at `fromSeconds`, what it said when someone was last there.
 *
 * Nothing here draws the page as the seconds go: `seconds()` reads the clock when asked, and `useTicking` draws it where
 * it shows. Only the question changes what the page shows.
 */
export function useStudyClock(fromSeconds = 0) {
  const [startedAt] = useState(() => Date.now() - fromSeconds * 1000)
  const [asking, setAsking] = useState<number | null>(null)
  const askedAt = useRef<number | null>(null)
  const deducted = useRef(0)
  const lastActive = useRef(Date.now())
  const away = useRef(false)
  const stopped = useRef<number | null>(null)

  useEffect(() => {
    const touch = () => { lastActive.current = Date.now() }
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const
    events.forEach(e => window.addEventListener(e, touch, { passive: true }))
    const check = setInterval(() => {
      if (away.current || askedAt.current != null || stopped.current != null) return
      if (Date.now() - lastActive.current > IDLE_ASK_MS) {
        askedAt.current = lastActive.current
        setAsking(askedAt.current)
      }
    }, 1000)
    return () => { events.forEach(e => window.removeEventListener(e, touch)); clearInterval(check) }
  }, [])

  const seconds = useCallback(() => Math.max(0, Math.floor(((stopped.current ?? Date.now()) - startedAt - deducted.current) / 1000)), [startedAt])
  const answered = useCallback((stoppedThen: boolean) => {
    if (stoppedThen && askedAt.current != null) deducted.current += Date.now() - askedAt.current
    askedAt.current = null
    lastActive.current = Date.now()
    setAsking(null)
  }, [])

  const setAway = useCallback((v: boolean) => { away.current = v; lastActive.current = Date.now() }, [])
  const stillHere = useCallback(() => answered(false), [answered])
  const stoppedEarlier = useCallback(() => answered(true), [answered])
  /** Stops the clock and says where it stopped. */
  const stop = useCallback(() => { stopped.current ??= Date.now(); return seconds() }, [seconds])
  return useMemo(() => ({ seconds, asking, setAway, stillHere, stoppedEarlier, stop }), [seconds, asking, setAway, stillHere, stoppedEarlier, stop])
}

/** Draws again every `ms` while `on`, for something on screen that counts (a clock, a countdown). */
export function useTicking(on = true, ms = 1000) {
  const [, tick] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    if (!on) return
    const t = setInterval(tick, ms)
    return () => clearInterval(t)
  }, [on, ms])
}
