import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError } from '../../lib/api'
import { useStudyClock } from '../../lib/clock'
import { navigate } from '../../lib/router'
import { missedIn, roundInProgress, shouldPing } from '../../lib/sitting'
import type { RoundInProgress } from '../../lib/sitting'
import type { Mark, Mode, OpenSitting, RoundDone, RoundKind, SittingActivity, SittingEnd, TidalTimer, TopicData } from '../../lib/types'

// A sitting's state: read, blank, write, mark, the round's result, and done once finished. The rounds so far (a sitting
// carried on starts with its own, ruling R23), the round under way, the clock, what Tidal says, and every call to the
// server. The round under way is kept in the browser as it goes, with its draft, so a reload carries on where it was
// and never shows the material again in the middle of a blank. While the clock counts as active (any input, or a
// countdown running) the server hears of it at most once a minute, with the clock and the go until target.

export type Phase = 'read' | 'blanking' | 'write' | 'mark' | 'result' | 'done'
export type Photo = { name: string; url: string }
/** The sitting this page is: the topic, the sitting's number, what Tidal said at its start, and the open sitting it
 * carries on, if it does. */
export type Setup = { data: TopicData; id: number; tidal: TidalTimer; resumed: OpenSitting | null }
/** What the address asked for: read first (or straight to writing), on paper, a go until target. */
export type Asked = { readFirst: boolean; paper: boolean; target: number | null }
/** A round the server refused because the sitting has finished meanwhile: its body, to save in a new sitting. */
export type RoundBody = { kind: RoundKind; mode: Mode; attempt: string; photo: string | null; results: Record<string, Mark> }
export type Ending = { failed: boolean; error: string; final: boolean; status: number } | null

const store = {
  get(key: string) { try { return localStorage.getItem(key) } catch { return null } },
  set(key: string, value: string) { try { localStorage.setItem(key, value) } catch { /* private mode */ } },
  remove(key: string) { try { localStorage.removeItem(key) } catch { /* private mode */ } },
}
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')
/** Why a finish can't go through, when trying again won't help. */
const FINAL: Record<number, string> = {
  401: "You've been signed out.",
  403: 'Your account is waiting for approval.',
  404: 'This star was deleted on another screen.',
}

/** The attempt for round `key`, saved as he types; a new round starts empty. */
function useDraft(key: string) {
  const [text, setText] = useState(() => store.get(key) ?? '')
  const [forKey, setForKey] = useState(key)
  if (forKey !== key) {
    setForKey(key)
    setText(store.get(key) ?? '')
  }
  const write = useCallback((v: string) => {
    setText(v)
    store.set(key, v)
  }, [key])
  return [text, write] as const
}

export function useSitting(setup: Setup, asked: Asked, onGone: (round: RoundBody, target: number | null) => Promise<void>) {
  const { data, id } = setup
  const { topic, subject } = data
  const allIds = useMemo(() => topic.points.map(p => p.id), [topic.points])
  const roundKey = `blank:round:${id}`
  const skyHref = `/sky?subject=${subject.id}&star=${topic.id}`

  const [rounds, setRounds] = useState<RoundDone[]>(() => setup.resumed?.rounds ?? [])
  const n = (rounds[rounds.length - 1]?.n ?? 0) + 1
  // The round under way when the page was last here, read once.
  const [kept] = useState<RoundInProgress | null>(() => roundInProgress(store.get(roundKey), n, new Set(allIds)))
  const last = rounds[rounds.length - 1]
  const [kind, setKind] = useState<RoundKind>(kept?.kind ?? 'full')
  const [ids, setIds] = useState<string[]>(kept?.ids ?? allIds)
  const [mode, setMode] = useState<Mode>(kept?.mode ?? (asked.paper ? 'paper' : last?.mode ?? 'typed'))
  const [phase, setPhase] = useState<Phase>(kept?.phase ?? (last ? 'result' : asked.readFirst ? 'read' : 'write'))
  const [marks, setMarks] = useState<Record<string, Mark>>(kept?.marks ?? {})
  const [target, setTarget] = useState<number | null>(setup.resumed ? setup.resumed.target : asked.target)
  const [tidal, setTidal] = useState<TidalTimer>(setup.tidal)
  const [attempt, write] = useDraft(`blank:draft:${id}:${n}`)
  // A photo kept with the round comes back from the server's copy (the browser's own went with the reload).
  const [photo, setPhoto] = useState<Photo | null>(() => (kept?.photo ? { name: kept.photo, url: `/api/files/${kept.photo}` } : null))
  const [saving, setSaving] = useState<{ busy: boolean; error: string }>({ busy: false, error: '' })
  const [ending, setEnding] = useState<Ending>(null)
  const [end, setEnd] = useState<SittingEnd | null>(null)
  const [countdownUntil, setCountdownUntil] = useState<number | null>(null)
  const clock = useStudyClock(setup.resumed?.elapsed ?? 0)

  // Reading, the blank and writing on paper are revising away from the screen: no "Still revising?" then; nor once the
  // sitting is finished, or finishing.
  const away = phase === 'read' || phase === 'blanking' || (phase === 'write' && mode === 'paper') || phase === 'done' || ending != null
  useEffect(() => { clock.setAway(away) }, [away, clock.setAway])
  // A countdown runs only where it is on screen.
  useEffect(() => {
    if (phase !== 'read' && !(phase === 'write' && mode === 'paper')) setCountdownUntil(null)
  }, [phase, mode])

  // The round under way, kept as it goes; gone once it is scored or the sitting finished.
  useEffect(() => {
    if (phase === 'result' || phase === 'done') store.remove(roundKey)
    else store.set(roundKey, JSON.stringify({ n, kind, ids, mode, phase: phase === 'blanking' ? 'write' : phase, marks, photo: photo?.name ?? null }))
  }, [roundKey, n, kind, ids, mode, phase, marks, photo])

  // ---------- activity ----------
  const live = useRef({ seconds: clock.seconds, target, countdownUntil, ended: false })
  live.current = { seconds: clock.seconds, target, countdownUntil, ended: end != null || ending != null }
  const lastPing = useRef(0)
  const lastInput = useRef(Date.now())
  const ping = useCallback(() => {
    lastPing.current = Date.now()
    api.post<SittingActivity>(`/api/sittings/${id}/activity`, { seconds: live.current.seconds, target: live.current.target })
      .then(r => { if (!live.current.ended) setTidal(r.tidal) })
      .catch(() => { /* Tidal's word stays as it was; the next minute tries again */ })
  }, [id])
  useEffect(() => {
    const touch = () => { lastInput.current = Date.now() }
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart', 'input'] as const
    events.forEach(e => window.addEventListener(e, touch, { passive: true, capture: true }))
    ping() // at once, then at most once a minute
    const every = setInterval(() => {
      const { ended, countdownUntil: until } = live.current
      if (!ended && shouldPing({ now: Date.now(), lastPing: lastPing.current, lastInput: lastInput.current, countdownUntil: until })) ping()
    }, 5_000)
    return () => {
      events.forEach(e => window.removeEventListener(e, touch, { capture: true }))
      clearInterval(every)
    }
  }, [ping])

  // ---------- the steps ----------
  const go = (next: Phase) => {
    setPhase(next)
    window.scrollTo(0, 0)
  }

  /** The next round: on every point, or on the last round's missed ones; through the material first, or straight to writing. */
  const nextRound = (k: RoundKind, look: boolean) => {
    setKind(k)
    setIds(k === 'missed' && last ? missedIn(last) : allIds)
    setMarks({})
    setPhoto(null)
    setSaving({ busy: false, error: '' })
    go(look ? 'read' : 'write')
  }

  const saveRound = async () => {
    if (saving.busy) return
    const results = Object.fromEntries(ids.map(i => [i, marks[i] ?? 0])) as Record<string, Mark>
    const body: RoundBody = { kind, mode, attempt, photo: photo?.name ?? null, results }
    setSaving({ busy: true, error: '' })
    try {
      const r = await api.post<{ n: number; got: number; total: number }>(`/api/sittings/${id}/rounds`, body)
      store.remove(`blank:draft:${id}:${n}`)
      setRounds(rs => [...rs, { n: r.n, kind, mode, got: r.got, total: r.total, results }])
      setSaving({ busy: false, error: '' })
      go('result')
    } catch (e) {
      // Finished meanwhile, on another screen or after 12 hours with nothing happening: this round starts a new sitting,
      // and nothing of this one is kept in the browser.
      if (e instanceof ApiError && e.status === 409) {
        store.remove(`blank:draft:${id}:${n}`)
        store.remove(roundKey)
        try {
          await onGone(body, target)
          return
        } catch (again) {
          setSaving({ busy: false, error: message(again) })
          return
        }
      }
      setSaving({ busy: false, error: message(e) })
    }
  }

  // The finish stands at the moment it was asked for; one that fails is tried again, never taken as done.
  const stoppedAt = useRef<number | null>(null)
  const finishing = useRef(false)
  const finish = useCallback(async () => {
    if (finishing.current || end) return
    finishing.current = true
    if (stoppedAt.current == null) stoppedAt.current = clock.stop()
    const seconds = stoppedAt.current
    setEnding({ failed: false, error: '', final: false, status: 0 })
    for (let tries = 1; ; tries++) {
      try {
        const r = await api.post<SittingEnd>(`/api/sittings/${id}/end`, { seconds })
        store.remove(roundKey)
        store.remove(`blank:draft:${id}:${n}`)
        finishing.current = false
        // Nothing marked: nothing to show; back to the star, and this sitting's address out of the history.
        if (!r.rounds.length) return navigate(skyHref, true)
        setEnd(r)
        setEnding(null)
        setPhase('done')
        return
      } catch (e) {
        const status = e instanceof ApiError ? e.status : 0
        const final = status in FINAL
        if (final || tries >= 3) {
          finishing.current = false
          setEnding({ failed: true, error: FINAL[status] ?? message(e), final, status })
          return
        }
        await sleep(tries * 1500)
      }
    }
  }, [end, clock.stop, id, roundKey, n, skyHref])

  return {
    data, rounds, last, n, kind, ids, mode, phase, marks, target, tidal, attempt, photo, saving, ending, end, clock, skyHref,
    setKind, setMode, setMarks, setTarget, setPhoto, write, setCountdownUntil,
    blank: () => setPhase('blanking'),
    written: () => go('write'),
    markIt: () => go('mark'),
    nextRound, saveRound, finish,
  }
}

export type Sitting = ReturnType<typeof useSitting>
