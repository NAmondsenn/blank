import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { api, ApiError, errorText } from '../lib/api'
import { Link, cameInApp, navigate, query, takeArrival } from '../lib/router'
import { store } from '../lib/kept'
import { draftKey, keptRound, leftRound, roundKey, sittingArrival } from '../lib/sitting'
import type { CardEdits } from '../lib/sitting'
import type { SittingStart, StartBody, TopicData } from '../lib/types'
import { NightSky } from '../components/stars/NightSky'
import { StarIcon } from '../components/stars/Star'
import { HealMoment } from '../components/stars/HealMoment'
import { Bar } from './sitting/Bar'
import { Blanking, measureBlank } from './sitting/Blanking'
import type { BlankPlan } from './sitting/Blanking'
import { EndDialog, StillRevising } from './sitting/Dialogs'
import { Done } from './sitting/Done'
import { MarkDock, MarkStep } from './sitting/Mark'
import { ReadDock, ReadStep } from './sitting/Read'
import { ResultStep } from './sitting/Result'
import { Writing } from './sitting/Write'
import { forgetSitting, useSitting } from './sitting/useSitting'
import type { Asked, RoundBody, Setup, Sitting } from './sitting/useSitting'
import './sitting.css'

// A sitting, in the Stars world: read the material, blank it (it drifts away as specks of light), write down everything
// remembered, typed or on paper, light the points got, and go again until done or until a go until target; then the heal
// moment. A topic with a sitting still open from the last 12 hours carries it on, and one whose sitting finished with a
// round half done, its words still in this browser, starts the next on that round. Only the app's own links
// and buttons here start a sitting, or say they opened one: a reload, a restored tab, a typed or bookmarked
// address, Back or Forward, or the full load of "Sign in again" carries an open one on unmarked, and with none open puts
// the topic page in this one's place. The steps are in ./sitting, their state in useSitting.

export function SittingPage({ topicId, path, account }: { topicId: number; path: string; account: string }) {
  // What the address asked for. Its go until target is for arriving only: the sitting takes it as it opens, and then it
  // leaves the address and this page's memory of it (dropTarget).
  const [asked, setAsked] = useState<Asked>(() => askedIn(path))
  // Whether the user came by one of the app's own links or buttons: read as the page opens, then the mark is taken out of the
  // history entry, so a reload, a restored tab, Back or Forward to it later finds none.
  const [inApp] = useState(() => cameInApp(history.state))
  useEffect(takeArrival, [])
  // Whether this page is still on screen, so a late answer never puts the topic page in the place of one the user has gone on to.
  const here = useRef(false)
  useEffect(() => {
    here.current = true
    return () => { here.current = false }
  }, [])
  const [setup, setSetup] = useState<Setup | null>(null)
  const [problem, setProblem] = useState<{ error: string; status: number } | null>(null)
  const [notice, setNotice] = useState('')
  // Bumped when the open sitting finished meanwhile and a round started a new one: the page opens that one.
  const [generation, setGeneration] = useState(0)
  const opened = useRef(-1)
  // That new sitting, once made: a round that fails to go into it is tried there again, never in yet another.
  const moved = useRef<number | null>(null)

  useEffect(() => {
    if (opened.current === generation) return
    opened.current = generation
    // Opened again after a round found its sitting finished (onGone): that round, the user's own, started the new one.
    open(topicId, asked.target, account, inApp || generation > 0, () => here.current)
      .then(s => {
        // No sitting open, and the user didn't come by the app's own way: the topic page, in this one's place, so Back never
        // lands here again. Its button starts a sitting.
        if (!s) {
          if (here.current) navigate(`/topic/${topicId}`, true)
          return
        }
        setSetup(s)
        setProblem(null)
        if (asked.target != null) {
          dropTarget()
          setAsked(a => ({ ...a, target: null }))
        }
      })
      .catch(e => setProblem({ error: errorText(e), status: e instanceof ApiError ? e.status : 0 }))
  }, [topicId, generation, asked.target, account, inApp])

  // The sitting finished while this round was under way: the round goes in a new sitting, which the page carries on. The
  // round doesn't carry the clock: that was the finished sitting's.
  const onGone = useCallback(async (round: RoundBody, target: number | null) => {
    if (moved.current == null) {
      const start = await api.post<SittingStart>('/api/sittings', { topicId, target: target ?? 0 } satisfies StartBody)
      forgetSitting(account, start.id)
      moved.current = start.id
    }
    await api.post(`/api/sittings/${moved.current}/rounds`, { ...round, n: 1 })
    moved.current = null
    setNotice('That sitting had finished, so this round started a new one.')
    setSetup(null)
    setGeneration(g => g + 1)
  }, [topicId, account])

  if (problem) return <Trouble {...problem} topicId={topicId} />
  if (!setup) return <Opening />
  return <Room key={setup.id} setup={setup} asked={asked} onGone={onGone} notice={notice} />
}

/** What the address asks of a sitting: `read=0` goes straight to writing, `mode=paper` writes on paper, and `target` is
 * a go until target. */
function askedIn(path: string): Asked {
  const q = query(path)
  const target = Number(q.get('target'))
  return {
    readFirst: q.get('read') !== '0',
    paper: q.get('mode') === 'paper',
    target: Number.isFinite(target) && target >= 1 ? Math.min(100, Math.round(target)) : null,
  }
}

/** Takes the go until target out of the address once the sitting has it, keeping the rest, so only arriving applies it:
 * a reload, or the new sitting after a 409, carries on with the target set in the page. Not a navigation: the page
 * stays as it is, and so does the entry's state (its arrival mark was taken as the page opened). */
function dropTarget() {
  const url = new URL(location.href)
  if (!url.searchParams.has('target')) return
  url.searchParams.delete('target')
  history.replaceState(history.state, '', url.pathname + url.search + url.hash)
}

/** The topic, and its open sitting to carry on, or a new one (with nothing kept in the browser under its number), or
 * null for the topic page: only a page the user came to by the app's own links or buttons (`inApp`) starts one, or says it
 * opened one (sittingArrival), and only while they are still on it (`here`): one left while it was opening starts nothing.
 * A go until target asked for stands over the one an open sitting had. A new sitting takes over the round an earlier one
 * of the topic left behind in this browser (leftRound). */
async function open(topicId: number, target: number | null, account: string, inApp: boolean, here: () => boolean): Promise<Setup | null> {
  const data = await api.get<TopicData>(`/api/topics/${topicId}`)
  const { go, opened } = sittingArrival(data.open != null, inApp)
  if (go === 'topic page' || !here()) return null
  if (data.open) return { data, id: data.open.id, tidal: data.open.tidal, resumed: data.open, target: target ?? data.open.target, account, opened, carried: false }
  const start = await api.post<SittingStart>('/api/sittings', { topicId, target: target ?? 0 } satisfies StartBody)
  const left = leftRound(account, topicId, null, new Set(data.topic.points.map(p => p.id)), Date.now(), store.get, store.keys())
  forgetSitting(account, start.id)
  if (left.round) {
    store.set(draftKey(account, start.id, 1), left.round.attempt)
    store.set(roundKey(account, start.id), keptRound(1, topicId, left.round.round, left.round.at))
  }
  for (const key of left.keys) if (key !== roundKey(account, start.id) && key !== draftKey(account, start.id, 1)) store.remove(key)
  return { data, id: start.id, tidal: start.tidal, resumed: null, target, account, opened, carried: left.round != null }
}

function Room({ setup, asked, onGone, notice }: { setup: Setup; asked: Asked; onGone: (round: RoundBody, target: number | null) => Promise<void>; notice: string }) {
  const s = useSitting(setup, asked, onGone)
  const { data, phase } = s
  const materialRef = useRef<HTMLDivElement>(null)
  const doneRef = useRef<HTMLHeadingElement>(null)
  const [plan, setPlan] = useState<BlankPlan | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [moment, setMoment] = useState(true)
  const [sent, setSent] = useState<string | null>(null)
  const [cardEdits, setCardEdits] = useState<CardEdits>({})
  // The moment and the finished page say how the star stands as the finish answered.
  const endedAt = useMemo(() => (s.end ? Date.now() : 0), [s.end])
  // The night behind it all never changes, so marking a point or a new step doesn't draw its stars again.
  const night = useMemo(() => <div className="sit-night" aria-hidden="true"><NightSky /></div>, [])

  const blankIt = () => {
    const quick = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    setPlan(measureBlank(materialRef.current, quick))
    s.blank()
  }
  const closeMoment = () => {
    setMoment(false)
    requestAnimationFrame(() => doneRef.current?.focus({ preventScroll: true }))
  }

  // While it finishes, and if the finish fails, only the finishing card can be reached: nothing behind it starts a round
  // on a stopped clock.
  return (
    <div className="sit" data-phase={phase} data-stage={data.star.stage} style={{ '--c': data.subject.colour } as CSSProperties}>
      <div className="sit-page" inert={s.ending != null || undefined}>
        {night}
        <Bar s={s} onClose={() => setConfirming(true)} />
        {notice && phase === 'result' && s.rounds.length === 1 && <p className="sit-notice" role="status">{notice}</p>}
        {s.carried && (phase === 'write' || phase === 'mark') && (
          <p className="sit-notice" role="status">
            You left this round unfinished, so here it is again.{' '}
            <button type="button" className="sit-link" onClick={s.startAfresh}>Start afresh instead</button>
          </p>
        )}

        {phase === 'read' && <ReadStep s={s} materialRef={materialRef} />}
        {(phase === 'read' || phase === 'blanking') && <ReadDock s={s} onBlank={blankIt} leaving={phase === 'blanking'} />}
        {phase === 'blanking' && plan && <Blanking plan={plan} onDone={s.written} />}
        {phase === 'write' && <Writing s={s} />}
        {phase === 'mark' && <><MarkStep s={s} /><MarkDock s={s} /></>}
        {phase === 'result' && <ResultStep s={s} cards={{ sent, onSent: setSent, edits: cardEdits, onEdits: setCardEdits }} />}
        {phase === 'done' && s.end && <Done s={s} now={endedAt} headingRef={doneRef} cards={{ sent, onSent: setSent, edits: cardEdits, onEdits: setCardEdits }} />}

        {s.clock.asking != null && !confirming && <StillRevising onStopped={s.clock.stoppedEarlier} onStill={s.clock.stillHere} />}
        {confirming && <EndDialog rounds={s.rounds.length} onKeep={() => setConfirming(false)} onEnd={() => { setConfirming(false); s.finish() }} />}
        {phase === 'done' && s.end && moment && (
          <HealMoment name={data.topic.name} end={s.end} backHref={s.backHref} now={endedAt} onClose={closeMoment} />
        )}
      </div>
      {s.ending && <Finishing s={s} />}
    </div>
  )
}

/** Finishing: under way, or failed and waiting to be tried again (a failed finish is never taken as done). Failed, it is
 * modal: focus goes to "Try again" (or the way out, when trying again won't help) and the page behind is inert. */
function Finishing({ s }: { s: Sitting }) {
  const e = s.ending
  const box = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const errorId = useId()
  const keptId = useId()
  const failed = e?.failed ?? false
  useEffect(() => {
    if (failed) box.current?.querySelector<HTMLElement>('.sit-finishing-go > *')?.focus()
  }, [failed])
  if (!e) return null
  if (!e.failed) return <div className="sit-finishing" role="status"><p>Finishing the sitting…</p></div>
  // A star deleted meanwhile took its rounds with it. What to do next is in the error itself, or on the buttons.
  const kept = e.status === 404 ? '' : 'Your rounds are saved.'
  return (
    <div className="sit-finishing" ref={box} role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={kept ? `${errorId} ${keptId}` : errorId}>
      <p><b id={titleId}>The sitting couldn't be finished.</b> <span id={errorId}>{e.error}</span></p>
      {kept && <p className="sit-finishing-sub" id={keptId}>{kept}</p>}
      <div className="sit-finishing-go">
        {!e.final && <button type="button" className="pill" onClick={s.finish}>Try again</button>}
        {/* Signed out: a fresh page asks to sign in, and then carries the sitting on. */}
        {e.status === 401 ? <a className="pill" href={`/sit/${s.data.topic.id}`}>Sign in again</a> : <Link className="pill-glass" to={s.backHref} replace>Back home</Link>}
      </div>
    </div>
  )
}

function Opening() {
  return (
    <div className="sit sit-opening" aria-busy="true">
      <div className="sit-night" aria-hidden="true"><NightSky /></div>
      <span className="st-tw"><StarIcon stage="shining" size={34} /></span>
      <p className="sr-only">Opening the sitting</p>
    </div>
  )
}

function Trouble({ error, status, topicId }: { error: string; status: number; topicId: number }) {
  const gone = status === 404
  return (
    <div className="sit sit-opening">
      <div className="sit-night" aria-hidden="true"><NightSky /></div>
      <div className="sit-trouble" role="alert">
        <h1>{gone ? 'This topic is not in your sky' : "The sitting didn't open"}</h1>
        <p>{gone ? 'It may have been deleted on another screen.' : error}</p>
        {/* Signed out: a fresh page asks to sign in. */}
        {status === 401 ? <a className="pill" href={`/sit/${topicId}`}>Sign in again</a> : <Link className="pill" to="/" replace>Back home</Link>}
      </div>
    </div>
  )
}
