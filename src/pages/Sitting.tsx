import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { api, ApiError } from '../lib/api'
import { Link, query } from '../lib/router'
import type { SittingStart, TopicData } from '../lib/types'
import { MilkyWay } from '../components/stars/MilkyWay'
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
import { useSitting } from './sitting/useSitting'
import type { Asked, RoundBody, Setup, Sitting } from './sitting/useSitting'
import './sitting.css'

// A sitting, in the Stars world: read the material, blank it (it drifts away as specks of light), write down everything
// remembered, typed or on paper, light the points got, and go again until done or until a go until target; then the heal
// moment. A topic with a sitting still open from the last 12 hours carries it on (ruling R23). The steps are in
// ./sitting, their state in useSitting.

export function SittingPage({ topicId, path }: { topicId: number; path: string }) {
  const q = query(path)
  const target = Number(q.get('target'))
  const asked: Asked = {
    readFirst: q.get('read') !== '0',
    paper: q.get('mode') === 'paper',
    target: Number.isFinite(target) && target >= 1 ? Math.min(100, Math.round(target)) : null,
  }
  const [setup, setSetup] = useState<Setup | null>(null)
  const [problem, setProblem] = useState<{ error: string; gone: boolean } | null>(null)
  const [notice, setNotice] = useState('')
  // Bumped when the open sitting finished meanwhile and a round started a new one: the page opens that one.
  const [generation, setGeneration] = useState(0)
  const opened = useRef(-1)

  useEffect(() => {
    if (opened.current === generation) return
    opened.current = generation
    open(topicId, asked.target)
      .then(s => { setSetup(s); setProblem(null) })
      .catch(e => setProblem({ error: e instanceof Error ? e.message : 'Something went wrong', gone: e instanceof ApiError && e.status === 404 }))
  }, [topicId, generation, asked.target])

  // The sitting finished while this round was under way: the round goes in a new sitting, which the page carries on.
  const onGone = useCallback(async (round: RoundBody, target: number | null) => {
    const start = await api.post<SittingStart>('/api/sittings', { topicId, target })
    await api.post(`/api/sittings/${start.id}/rounds`, round)
    setNotice('That sitting had finished, so this round started a new one.')
    setSetup(null)
    setGeneration(g => g + 1)
  }, [topicId])

  if (problem) return <Trouble {...problem} />
  if (!setup) return <Opening />
  return <Room key={setup.id} setup={setup} asked={asked} onGone={onGone} notice={notice} />
}

/** The topic, and its open sitting to carry on, or a new one. */
async function open(topicId: number, target: number | null): Promise<Setup> {
  const data = await api.get<TopicData>(`/api/topics/${topicId}`)
  if (data.open) return { data, id: data.open.id, tidal: data.open.tidal, resumed: data.open }
  const start = await api.post<SittingStart>('/api/sittings', { topicId, target })
  return { data, id: start.id, tidal: start.tidal, resumed: null }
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
  // The moment and the finished page say how the star stands as the finish answered.
  const endedAt = useMemo(() => (s.end ? Date.now() : 0), [s.end])

  const blankIt = () => {
    const quick = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    setPlan(measureBlank(materialRef.current, quick))
    s.blank()
  }
  const closeMoment = () => {
    setMoment(false)
    requestAnimationFrame(() => doneRef.current?.focus({ preventScroll: true }))
  }

  return (
    <div className="sit" data-phase={phase} data-stage={data.star.stage} style={{ '--c': data.subject.colour } as CSSProperties}>
      <div className="sit-night" aria-hidden="true"><MilkyWay band={false} /></div>
      <Bar s={s} onClose={() => setConfirming(true)} />
      {notice && phase === 'result' && s.rounds.length === 1 && <p className="sit-notice" role="status">{notice}</p>}

      {phase === 'read' && <ReadStep s={s} materialRef={materialRef} />}
      {(phase === 'read' || phase === 'blanking') && <ReadDock s={s} onBlank={blankIt} leaving={phase === 'blanking'} />}
      {phase === 'blanking' && plan && <Blanking plan={plan} onDone={s.written} />}
      {phase === 'write' && <Writing s={s} />}
      {phase === 'mark' && <><MarkStep s={s} /><MarkDock s={s} /></>}
      {phase === 'result' && <ResultStep s={s} sent={sent} onSent={setSent} />}
      {phase === 'done' && s.end && <Done s={s} now={endedAt} headingRef={doneRef} sent={sent} onSent={setSent} />}

      {s.ending && <Finishing s={s} />}
      {s.clock.asking != null && !confirming && <StillRevising onStopped={s.clock.stoppedEarlier} onStill={s.clock.stillHere} />}
      {confirming && <EndDialog rounds={s.rounds.length} onKeep={() => setConfirming(false)} onEnd={() => { setConfirming(false); s.finish() }} />}
      {phase === 'done' && s.end && moment && (
        <HealMoment name={data.topic.name} end={s.end} skyHref={s.skyHref} now={endedAt} onClose={closeMoment} />
      )}
    </div>
  )
}

/** Finishing: under way, or failed and waiting to be tried again (a failed finish is never taken as done). */
function Finishing({ s }: { s: Sitting }) {
  const e = s.ending
  if (!e) return null
  return (
    <div className="sit-finishing" role={e.failed ? 'alert' : 'status'}>
      {!e.failed ? <p>Finishing the sitting…</p> : (
        <>
          <p><b>The sitting couldn't be finished.</b> {e.error}</p>
          <p className="sit-finishing-sub">{e.final ? 'Your rounds are saved.' : 'Your rounds are saved. Check the connection and try again.'}</p>
          <div className="sit-finishing-go">
            {!e.final && <button type="button" className="pill" onClick={s.finish}>Try again</button>}
            {/* Signed out: a fresh page asks to sign in, and then carries the sitting on. */}
            {e.status === 401 ? <a className="pill" href={`/sit/${s.data.topic.id}`}>Sign in again</a> : <Link className="pill-glass" to={s.skyHref} replace>Back to your sky</Link>}
          </div>
        </>
      )}
    </div>
  )
}

function Opening() {
  return (
    <div className="sit sit-opening" aria-busy="true">
      <div className="sit-night" aria-hidden="true"><MilkyWay band={false} /></div>
      <span className="st-tw"><StarIcon stage="shining" size={34} /></span>
      <p className="sr-only">Opening the sitting</p>
    </div>
  )
}

function Trouble({ error, gone }: { error: string; gone: boolean }) {
  return (
    <div className="sit sit-opening">
      <div className="sit-night" aria-hidden="true"><MilkyWay band={false} /></div>
      <div className="sit-trouble" role="alert">
        <h1>{gone ? 'This star is not in your sky' : "The sitting didn't open"}</h1>
        <p>{gone ? 'It may have been deleted on another screen.' : error}</p>
        <Link className="pill" to="/sky" replace>Back to your sky</Link>
      </div>
    </div>
  )
}
