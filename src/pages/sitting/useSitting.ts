import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError, errorText } from '../../lib/api'
import { useStudyClock } from '../../lib/clock'
import { navigate } from '../../lib/router'
import { hintsFor } from '../../lib/points'
import { draftKey, missedIn, owesPing, presentOnStep, roundInProgress, roundKey as roundKeyOf, shouldPing, sittingKeys } from '../../lib/sitting'
import type { PingState, RoundInProgress } from '../../lib/sitting'
import { useWakeLock } from '../../lib/wake-lock'
import type { ActivityBody, EndBody, Mark, Mode, OpenSitting, RoundDone, RoundKind, SittingActivity, SittingEnd, TidalTimer, TopicData } from '../../lib/types'

// A sitting's state: read, blank, write, mark, the round's result, and done once finished. The rounds so far (a sitting
// carried on starts with its own, ruling R23), the round under way, the clock, what Tidal says, and every call to the
// server. The round under way is kept in the browser as it goes, with its draft, so a reload carries on where it was
// and never shows the material again in the middle of a blank.
//
// The server hears that someone is at the sitting at most once a minute, with the clock and the go until target: after
// any input, and all along while the read step or paper writing is on screen, touched or not, for up to 3 hours after
// the step began or the last touch (ruling R26), with the screen kept on meanwhile (R27). As the page is hidden, the
// one this minute owes goes at once (R25). As it is left inside the app (Back, a link, any other page), it says so with
// the clock unless its finish has gone through or is under way (R37); never as it is hidden or closed, as a phone
// locked for paper writing is still in use. A page he opened by the app's own links or buttons says so on its pings
// until one is answered, so that only such a return after a leave settles it again with Tidal (R38); a reload, a
// restored tab, a typed address, Back or Forward never does (R39). Each round saved carries the clock as well.

export type Phase = 'read' | 'blanking' | 'write' | 'mark' | 'result' | 'done'
export type Photo = { name: string; url: string }
/** The sitting this page is: the topic, the sitting's number, what Tidal said at its start, the open sitting it carries
 * on, if it does, the go until target it starts the page with (the address's on arriving, else the sitting's), the
 * signed-in account, whose id keys what the browser keeps for the sitting, and whether he opened it by the app's own
 * links or buttons (`opened`, ruling R39). */
export type Setup = {
  data: TopicData; id: number; tidal: TidalTimer; resumed: OpenSitting | null; target: number | null; account: string; opened: boolean
}
/** What the address asked for: read first (or straight to writing), on paper, a go until target (for arriving only). */
export type Asked = { readFirst: boolean; paper: boolean; target: number | null }
/** A round the server refused because the sitting has finished meanwhile: its body, to save in a new sitting. */
export type RoundBody = { kind: RoundKind; mode: Mode; attempt: string; photo: string | null; results: Record<string, Mark> }
export type Ending = { failed: boolean; error: string; final: boolean; status: number } | null
/** Saving a round: under way, or why it wasn't saved (and its status, so a 401 can offer to sign in again). */
export type Saving = { busy: boolean; error: string; status: number }

const store = {
  get(key: string) { try { return localStorage.getItem(key) } catch { return null } },
  set(key: string, value: string) { try { localStorage.setItem(key, value) } catch { /* private mode */ } },
  remove(key: string) { try { localStorage.removeItem(key) } catch { /* private mode */ } },
}
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
/** Why a round or a finish can't go through, in his words, where trying again won't help. */
const FINAL: Record<number, string> = {
  401: "You've been signed out.",
  403: 'Your account is waiting for approval.',
  404: 'This topic was deleted on another screen.',
}
const statusOf = (e: unknown) => (e instanceof ApiError ? e.status : 0)
/** A finish that trying again won't help: one of the above, or a 400, which says in the server's words what was wrong. */
const isFinal = (status: number) => status === 400 || status in FINAL
/** Why it failed, as whole sentences: never a browser's own words (a call that never got there says so plainly). */
const said = (e: unknown) => FINAL[statusOf(e)] ?? errorText(e)
const unsaved = (e: unknown): Saving => ({ busy: false, error: said(e), status: statusOf(e) })

/** A sitting page's leave, by the sitting's number, queued as the page unmounts: the same sitting's page back at once
 * (StrictMode mounts each page twice as it starts) takes it back, so only a page really left says it was. */
const leaves = new Map<number, ReturnType<typeof setTimeout>>()

/** Clears what this browser kept under the account's sitting `id`, for a new sitting: its number can be one a deleted
 * star's sitting had, and nothing kept under it is this one's. */
export function forgetSitting(account: string, id: number) {
  let keys: string[] = []
  try { keys = Object.keys(localStorage) } catch { return }
  sittingKeys(account, id, keys).forEach(store.remove)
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
  const { data, id, account } = setup
  const { topic } = data
  const allIds = useMemo(() => topic.points.map(p => p.id), [topic.points])
  // The headings a round with hints shows: none that only repeat the topic's name, so there may be none at all, and then
  // a round with hints is not offered.
  const hints = useMemo(() => hintsFor(topic.points, topic.name), [topic.points, topic.name])
  const roundKey = roundKeyOf(account, id)
  const backHref = '/' // every way out of a sitting goes home (his ask, 18 December)

  const [rounds, setRounds] = useState<RoundDone[]>(() => setup.resumed?.rounds ?? [])
  const n = (rounds[rounds.length - 1]?.n ?? 0) + 1
  // The round under way when the page was last here, read once. A new sitting has none.
  const [kept] = useState<RoundInProgress | null>(() => (setup.resumed ? roundInProgress(store.get(roundKey), n, new Set(allIds)) : null))
  const last = rounds[rounds.length - 1]
  const [kind, setKind] = useState<RoundKind>(kept?.kind ?? 'full')
  const [ids, setIds] = useState<string[]>(kept?.ids ?? allIds)
  const [mode, setMode] = useState<Mode>(kept?.mode ?? (asked.paper ? 'paper' : last?.mode ?? 'typed'))
  const [phase, setPhase] = useState<Phase>(kept?.phase ?? (last ? 'result' : asked.readFirst ? 'read' : 'write'))
  const [marks, setMarks] = useState<Record<string, Mark>>(kept?.marks ?? {})
  // A go until target in the address stands over the one the sitting carried on had (worked out as it opened).
  const [target, setTarget] = useState<number | null>(setup.target)
  const [tidal, setTidal] = useState<TidalTimer>(setup.tidal)
  const draft = draftKey(account, id, n)
  const [attempt, write] = useDraft(draft)
  // A photo kept with the round comes back from the server's copy (the browser's own went with the reload).
  const [photo, setPhoto] = useState<Photo | null>(() => (kept?.photo ? { name: kept.photo, url: `/api/files/${kept.photo}` } : null))
  const [saving, setSaving] = useState<Saving>({ busy: false, error: '', status: 0 })
  const [ending, setEnding] = useState<Ending>(null)
  const [end, setEnd] = useState<SittingEnd | null>(null)
  const clock = useStudyClock(setup.resumed?.elapsed ?? 0)
  const ended = end != null || ending != null

  // Reading, the blank and writing on paper are revising away from the screen: no "Still revising?" then; nor once the
  // sitting is finished, or finishing.
  const away = phase === 'read' || phase === 'blanking' || (phase === 'write' && mode === 'paper') || phase === 'done' || ending != null
  useEffect(() => { clock.setAway(away) }, [away, clock.setAway])

  // The photo shown from this browser's own copy is let go once it is replaced or removed.
  useEffect(() => {
    const url = photo?.url
    return () => { if (url?.startsWith('blob:')) URL.revokeObjectURL(url) }
  }, [photo?.url])

  // The round under way, kept as it goes; gone once it is scored or the sitting finished.
  useEffect(() => {
    if (phase === 'result' || phase === 'done') store.remove(roundKey)
    else store.set(roundKey, JSON.stringify({ n, kind, ids, mode, phase: phase === 'blanking' ? 'write' : phase, marks, photo: photo?.name ?? null }))
  }, [roundKey, n, kind, ids, mode, phase, marks, photo])

  // ---------- activity ----------
  // The read step and paper writing count as someone there (ruling R26): `present` while they do, for the wake lock.
  const steady = !ended && (phase === 'read' || (phase === 'write' && mode === 'paper'))
  // `failed`: a finish that failed, which leaves the sitting open on the server (so leaving it still says so).
  const live = useRef({ target, ended, failed: ending?.failed ?? false })
  live.current = { target, ended, failed: ending?.failed ?? false }
  // He has just opened the sitting by the app's own links or buttons: its pings say so until one is answered, so that
  // after a leave the server settles it again for this page ("Carry on") and never for another page still open on it
  // (ruling R38), nor for a reload, a restored tab, a typed address, Back or Forward (R39).
  const opening = useRef(setup.opened)
  const lastPing = useRef(0)
  const lastInput = useRef(Date.now())
  const steadySince = useRef<number | null>(steady ? Date.now() : null)
  const [present, setPresent] = useState(steady)
  const presentNow = useRef(steady)
  const showPresent = useCallback((v: boolean) => {
    if (presentNow.current === v) return
    presentNow.current = v
    setPresent(v)
  }, [])
  const stateAt = useCallback((now: number): PingState => (
    { now, lastPing: lastPing.current, lastInput: lastInput.current, steadySince: steadySince.current }
  ), [])
  useEffect(() => {
    steadySince.current = steady ? Date.now() : null
    showPresent(steady)
  }, [steady, showPresent])
  useWakeLock(present)

  const ping = useCallback((hidden: boolean) => {
    lastPing.current = Date.now()
    const body: ActivityBody = { seconds: clock.seconds(), target: live.current.target ?? 0 }
    if (opening.current) body.opened = true
    const path = `/api/sittings/${id}/activity`
    ;(hidden ? api.postKept<SittingActivity>(path, body) : api.post<SittingActivity>(path, body))
      .then(r => {
        opening.current = false
        if (!live.current.ended) setTidal(r.tidal)
      })
      .catch(() => { /* Tidal's word stays as it was; the next minute tries again */ })
  }, [id, clock.seconds])
  // Left inside the app: the clock as a ping carries it, marked as leaving, so the server no longer counts the sitting in
  // use until it hears from it again. It goes a moment later, unless this sitting's page is back by then.
  const leave = useCallback(() => {
    // Not once the finish has gone through or is under way; after one that failed, the sitting is still open.
    if (live.current.ended && !live.current.failed) return
    const body: ActivityBody = { seconds: clock.seconds(), target: live.current.target ?? 0, leaving: true }
    clearTimeout(leaves.get(id))
    leaves.set(id, setTimeout(() => {
      leaves.delete(id)
      api.postKept<SittingActivity>(`/api/sittings/${id}/activity`, body).catch(() => { /* the sweep finishes it in time */ })
    }, 0))
  }, [id, clock.seconds])
  useEffect(() => {
    // Back at once (StrictMode's second mount): the leave just queued is taken back.
    clearTimeout(leaves.get(id))
    leaves.delete(id)
    const touch = () => { lastInput.current = Date.now() }
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart', 'input'] as const
    events.forEach(e => window.addEventListener(e, touch, { passive: true, capture: true }))
    ping(false) // at once, then at most once a minute
    const every = setInterval(() => {
      const state = stateAt(Date.now())
      showPresent(presentOnStep(state))
      if (!live.current.ended && shouldPing(state)) ping(false)
    }, 5_000)
    // Hidden (another app, the phone locked, the tab closed), the page may not get to send the next one: it goes now, once.
    let sentHidden = false
    const hide = () => {
      if (sentHidden || live.current.ended || !owesPing(stateAt(Date.now()))) return
      sentHidden = true
      ping(true)
    }
    const seen = () => {
      if (document.visibilityState === 'hidden') hide()
      else sentHidden = false
    }
    document.addEventListener('visibilitychange', seen)
    window.addEventListener('pagehide', hide)
    return () => {
      // Left inside the app (the browser's Back, the back gesture, a link), no pagehide comes: the leave goes instead,
      // with the clock the owed ping would have carried (pages M4). A page closed or hidden never runs this.
      leave()
      events.forEach(e => window.removeEventListener(e, touch, { capture: true }))
      clearInterval(every)
      document.removeEventListener('visibilitychange', seen)
      window.removeEventListener('pagehide', hide)
    }
  }, [id, ping, leave, stateAt, showPresent])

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
    setSaving({ busy: false, error: '', status: 0 })
    go(look ? 'read' : 'write')
  }

  const saveRound = async () => {
    if (saving.busy) return
    const results = Object.fromEntries(ids.map(i => [i, marks[i] ?? 0])) as Record<string, Mark>
    const body: RoundBody = { kind, mode, attempt, photo: photo?.name ?? null, results }
    setSaving({ busy: true, error: '', status: 0 })
    try {
      // With the clock, so a sitting carried on resumes from this moment.
      const r = await api.post<{ n: number; got: number; total: number }>(`/api/sittings/${id}/rounds`, { ...body, seconds: clock.seconds() })
      store.remove(draft)
      setRounds(rs => [...rs, { n: r.n, kind, mode, got: r.got, total: r.total, results }])
      setSaving({ busy: false, error: '', status: 0 })
      go('result')
    } catch (e) {
      // Finished meanwhile, on another screen or after 12 hours with nothing happening: this round goes in a new sitting
      // (made once, however many tries it takes), and nothing of this one is kept in the browser.
      if (statusOf(e) === 409) {
        store.remove(draft)
        store.remove(roundKey)
        try {
          await onGone(body, target)
          return
        } catch (again) {
          setSaving(unsaved(again))
          return
        }
      }
      setSaving(unsaved(e))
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
        const r = await api.post<SittingEnd>(`/api/sittings/${id}/end`, { seconds } satisfies EndBody)
        store.remove(roundKey)
        store.remove(draft)
        finishing.current = false
        // Nothing marked: nothing to show; back to the star, and this sitting's address out of the history.
        if (!r.rounds.length) return navigate(backHref, true)
        setEnd(r)
        setEnding(null)
        setPhase('done')
        return
      } catch (e) {
        const status = statusOf(e)
        const final = isFinal(status)
        if (final || tries >= 3) {
          finishing.current = false
          setEnding({ failed: true, error: said(e), final, status })
          return
        }
        await sleep(tries * 1500)
      }
    }
  }, [end, clock.stop, id, roundKey, draft, backHref])

  return {
    data, rounds, last, n, kind, ids, mode, phase, marks, target, tidal, attempt, photo, saving, ending, end, clock, backHref,
    hasHints: hints.length > 0, setKind, setMode, setMarks, setTarget, setPhoto, write,
    blank: () => setPhase('blanking'),
    written: () => go('write'),
    markIt: () => go('mark'),
    nextRound, saveRound, finish,
  }
}

export type Sitting = ReturnType<typeof useSitting>
