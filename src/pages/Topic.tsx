import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent } from 'react'
import { ArrowLeft, ChevronRight, PenLine, Trash2 } from 'lucide-react'
import { ApiError, api, errorText } from '../lib/api'
import { Link, navigate } from '../lib/router'
import { SOURCE_LABEL } from '../lib/format'
import { store } from '../lib/kept'
import { leftRound } from '../lib/sitting'
import { useAskFirst, useSize } from '../lib/hooks'
import { agoText, countdownText, readableColour, stageLabel, verbFor } from '../lib/sky'
import { NAME_MAX, UNKNOWN_COLOUR, lifeChart, lifeSaid, litBeforeWindow, missedPointText, missedText, noScoreText, openSittingWords, pointText, sittingWords } from '../lib/topic'
import type { Point, Sitting, TopicData, TopicFull } from '../lib/types'
import { group } from '../components/Material'
import { subjectLine } from '../components/stars/SkyCard'
import { StarMark } from '../components/stars/Star'
import { PointTidy } from '../components/PointTidy'
import './topic.css'

// A star's own page: the star large in its stage, its name, constellation and countdown, and the one thing to do (or
// "Carry on" a sitting still open); its life over the last 60 days; its sittings; the points it misses most;
// its points, which can be tidied; renaming it and deleting it.

const SHOWN_SITTINGS = 8
/** Room around the life chart's plot: the band labels to its right (less on a chart under 520 px wide) and the dates
 * below. The sheet takes the room the chart was drawn with as custom properties, so the words of an empty chart sit
 * over the plot whatever the width. */
const CHART_ROOM = { top: 10, bottom: 30, right: 92, narrowRight: 74, narrowBelow: 520 }

export function TopicPage({ id, account }: { id: number; account: string }) {
  const [data, setData] = useState<TopicData | null>(null)
  const [error, setError] = useState('')
  const [gone, setGone] = useState(false)

  const load = useCallback(() => {
    setError('')
    api.get<TopicData>(`/api/topics/${id}`)
      .then(setData)
      .catch(e => {
        if (e instanceof ApiError && e.status === 404) setGone(true)
        else setError(errorText(e))
      })
  }, [id])
  useEffect(load, [load])

  if (gone) {
    return (
      <main className="topic topic-alone">
        <h1>This topic isn't in your sky</h1>
        <p>It may have been deleted, or the link is wrong.</p>
        <Link className="pill" to="/sky">Open your sky</Link>
      </main>
    )
  }
  if (!data) {
    return (
      <main className="topic topic-alone" aria-busy={!error}>
        {error ? (
          <>
            <h1>The topic didn't open</h1>
            <p role="alert">{error}</p>
            <button type="button" className="pill-glass" onClick={load}>Try again</button>
          </>
        ) : <p className="topic-loading">Opening the topic…</p>}
      </main>
    )
  }
  return <TopicView data={data} account={account} onChange={setData} onReload={load} reloadError={error} />
}

/** The page once the star has opened. A later load that fails (after saving the points) leaves the star as it is and
 * says so, with a way to try again. */
function TopicView({ data, account, onChange, onReload, reloadError }: {
  data: TopicData; account: string; onChange: (d: TopicData) => void; onReload: () => void; reloadError: string
}) {
  const { topic, subject, star, open } = data
  const now = useMemo(() => Date.now(), [data])
  // A round left half done in a sitting that has finished since: starting the topic opens on it.
  const left = useMemo(
    () => !open && leftRound(account, topic.id, null, new Set(topic.points.map(p => p.id)), now, store.get, store.keys()).round != null,
    [open, account, topic, now],
  )
  const colour = subject?.colour ?? UNKNOWN_COLOUR
  const sky = `/sky?subject=${topic.subjectId}&star=${topic.id}`
  const facts = [
    SOURCE_LABEL[topic.sourceKind],
    topic.pointCount === 1 ? '1 point' : `${topic.pointCount} points`,
    topic.lastTested ? `Tested ${agoText(topic.lastTested, now)}` : 'Not tested yet',
  ].filter(Boolean).join(' · ')

  return (
    <main className="topic" style={{ '--c': colour } as CSSProperties}>
      <Link className="pill-glass topic-back" to={sky}><ArrowLeft size={18} aria-hidden="true" />Your sky</Link>
      <section className="topic-hero" data-stage={star.stage} aria-labelledby="topic-name">
        <div className="topic-star" aria-hidden="true">
          <svg viewBox="-64 -64 128 128" focusable="false">
            <StarMark stage={star.stage} x={0} y={0} fade={star.fade} life={star.life} seed={topic.id} />
          </svg>
        </div>
        <div className="topic-lead">
          {subject && <p className="topic-con" style={{ color: readableColour(colour) }}><i aria-hidden="true" />{subjectLine(subject)}</p>}
          <Name topic={topic} onRenamed={t => onChange({ ...data, topic: { ...topic, ...t } })} />
          <p className="topic-stage"><span><i aria-hidden="true" />{stageLabel(star.stage)}</span></p>
          <p className="topic-countdown">{countdownText(star, now)}</p>
          <p className="topic-facts">{facts}</p>
          <div className="topic-go">
            <Link className="pill" to={`/sit/${topic.id}`}>{open || left ? 'Carry on' : verbFor(star.stage)}</Link>
          </div>
          {left && <p className="topic-left">You left a round unfinished. It opens where you left it.</p>}
        </div>
      </section>

      <LifePanel data={data} />

      <div className="topic-grid">
        <Sittings sittings={topic.sittings} open={open} verb={verbFor(star.stage)} />
        <MostMissed topic={topic} />
      </div>

      <Points topic={topic} onSaved={t => { onChange({ ...data, topic: { ...topic, ...t } }); onReload() }} />
      {reloadError && (
        <div className="topic-stale" role="alert">
          <p>The topic didn't refresh. {reloadError}</p>
          <button type="button" className="pill-glass topic-small" onClick={onReload}>Try again</button>
        </div>
      )}
      <Delete topic={topic} />
    </main>
  )
}

// ---------- the name ----------

/** The star's name, and renaming it in place: Enter saves, Escape puts it back. */
function Name({ topic, onRenamed }: { topic: TopicFull; onRenamed: (t: TopicFull) => void }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(topic.name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const renameRef = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)

  // Back from the field, keyboard focus returns to the rename button.
  useEffect(() => {
    if (!editing && wasEditing.current) renameRef.current?.focus()
    wasEditing.current = editing
  }, [editing])

  const save = async () => {
    const name = value.trim()
    if (!name) return
    if (name === topic.name) {
      setEditing(false)
      return
    }
    setBusy(true)
    setError('')
    try {
      onRenamed(await api.put<TopicFull>(`/api/topics/${topic.id}`, { name }))
      setEditing(false)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const cancel = () => {
    setValue(topic.name)
    setError('')
    setEditing(false)
  }

  if (!editing) {
    return (
      <div className="topic-name" data-long={topic.name.length > 40 || undefined}>
        <h1 id="topic-name">{topic.name}</h1>
        <button ref={renameRef} type="button" className="topic-icon" aria-label="Rename this topic" title="Rename" onClick={() => { setValue(topic.name); setEditing(true) }}>
          <PenLine size={18} aria-hidden="true" />
        </button>
      </div>
    )
  }
  return (
    <form className="topic-rename" onSubmit={e => { e.preventDefault(); void save() }}>
      <h1 id="topic-name" className="sr-only">{topic.name}</h1>
      <label className="sr-only" htmlFor="topic-name-field">The topic's name</label>
      <input
        id="topic-name-field"
        className="topic-field"
        autoFocus
        value={value}
        maxLength={NAME_MAX}
        onChange={e => setValue(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); cancel() } }}
        aria-describedby={error ? 'topic-rename-error' : undefined}
      />
      <div className="topic-rename-go">
        <button type="submit" className="pill" disabled={busy || !value.trim()}>Save the name</button>
        <button type="button" className="pill-glass" onClick={cancel}>Cancel</button>
      </div>
      {error && <p id="topic-rename-error" className="topic-error" role="alert">{error}</p>}
    </form>
  )
}

// ---------- the life chart ----------

/** Life over the last 60 days: a line that falls between sittings and goes straight up at each one that counted, over
 * quiet bands in the stage colours. */
function LifePanel({ data }: { data: TopicData }) {
  const ref = useRef<HTMLDivElement>(null)
  const size = useSize(ref)
  const { life, topic, star } = data
  const counted = topic.sittings.filter(s => s.cold != null).length
  const width = Math.floor(size?.w ?? 0)
  const narrow = width > 0 && width < CHART_ROOM.narrowBelow
  const height = narrow ? 190 : 240
  const { top, bottom } = CHART_ROOM
  const right = narrow ? CHART_ROOM.narrowRight : CHART_ROOM.right
  const now = life.length ? life[life.length - 1].at : Date.now()
  const chart = width
    ? lifeChart(life, { now, box: { width, height, top, right, bottom, left: 0 }, litBefore: litBeforeWindow(life, counted), ticks: narrow ? 3 : 5 })
    : null
  const plotW = width - right
  const lit = !!chart?.line
  const said = lifeSaid(lit, chart?.jumps.length ?? 0, star.stage)

  return (
    <section className="topic-panel topic-life" aria-labelledby="topic-life-title">
      <h2 id="topic-life-title">Its life, the last 60 days</h2>
      <div className="topic-chart" ref={ref} style={{ '--chart-right': `${right}px`, '--chart-bottom': `${bottom}px` } as CSSProperties}>
        {chart && (
          <svg width={width} height={height} role="img" aria-label={said} focusable="false">
            {chart.bands.map(b => (
              <g key={b.stage} data-stage={b.stage} className="topic-band">
                <rect x={0} y={b.y} width={plotW} height={b.h} />
                <line x1={0} x2={plotW} y1={b.y} y2={b.y} />
                <text x={plotW + 12} y={b.y + b.h / 2}>{b.label}</text>
              </g>
            ))}
            <line className="topic-axis" x1={0} x2={plotW} y1={height - bottom} y2={height - bottom} />
            {chart.ticks.map((t, i) => (
              <text key={i} className="topic-tick" x={t.x} y={height - 9} textAnchor={i === 0 ? 'start' : i === chart.ticks.length - 1 ? 'end' : 'middle'}>{t.label}</text>
            ))}
            {lit && <path className="topic-line" d={chart.line} />}
            {chart.jumps.map((j, i) => <circle key={i} className={j.first ? 'topic-jump topic-first' : 'topic-jump'} cx={j.x} cy={j.y} r={j.first ? 5 : 4} />)}
            {lit && chart.now && <circle className="topic-now" data-stage={star.stage} cx={chart.now.x} cy={chart.now.y} r={6} />}
          </svg>
        )}
        {chart && !lit && <p className="topic-chart-empty"><span>Its life shows here once it's lit.</span></p>}
      </div>
    </section>
  )
}

// ---------- sittings ----------

/** The sittings, newest first: the open one under way, then each with its day, its first full round if it was from memory,
 * its best, its rounds and its time. */
function Sittings({ sittings, open, verb }: { sittings: Sitting[]; open: TopicData['open']; verb: string }) {
  const [all, setAll] = useState(false)
  const done = open ? sittings.filter(s => s.id !== open.id) : sittings
  const shown = all ? done : done.slice(0, SHOWN_SITTINGS - (open ? 1 : 0))
  const count = done.length + (open ? 1 : 0)

  return (
    <section className="topic-panel topic-sittings" aria-labelledby="topic-sittings-title">
      <h2 id="topic-sittings-title">Sittings</h2>
      {count === 0 ? (
        <p className="topic-quiet">No sittings yet. {verb} and the first one shows here.</p>
      ) : (
        <table>
          <thead>
            <tr><th scope="col">Day</th><th scope="col">From memory</th><th scope="col">Best</th><th scope="col">Rounds</th><th scope="col">Time</th></tr>
          </thead>
          <tbody>
            {open && <OpenRow open={open} />}
            {shown.map(s => <SittingRow key={s.id} sitting={s} />)}
          </tbody>
        </table>
      )}
      {!all && shown.length < done.length && (
        <button type="button" className="topic-more" onClick={() => setAll(true)}>Show all {count} sittings</button>
      )}
    </section>
  )
}

function OpenRow({ open }: { open: NonNullable<TopicData['open']> }) {
  const w = openSittingWords(open)
  return (
    <tr className="topic-open">
      <th scope="row">{w.date}</th>
      <td colSpan={2}><span className="topic-underway">Under way</span></td>
      <td>{w.rounds}</td>
      <td>{w.time}</td>
    </tr>
  )
}

/** A past sitting, which opens to look back at. The whole row takes a tap; the day is the link itself, for a keyboard, a
 * screen reader or a new tab. */
function SittingRow({ sitting }: { sitting: Sitting }) {
  const w = sittingWords(sitting)
  const to = `/sitting/${sitting.id}`
  const open = (e: MouseEvent) => {
    if (!e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) navigate(to)
  }
  return (
    <tr className="topic-past" title="Look back at this sitting" onClick={open}>
      <th scope="row"><Link to={to}>{w.date}</Link></th>
      {w.best != null
        ? <><td className={w.memory ? 'topic-score' : 'topic-dim'}>{w.memory ?? 'Read first'}</td><td className="topic-score">{w.best}</td></>
        : <td colSpan={2} className="topic-dim">{noScoreText(sitting.rounds)}</td>}
      <td>{w.rounds}</td>
      <td>{w.time}<ChevronRight size={16} aria-hidden="true" /></td>
    </tr>
  )
}

// ---------- the points ----------

/** The points missed most often, each with how often. */
function MostMissed({ topic }: { topic: TopicFull }) {
  return (
    <section className="topic-panel topic-missed" aria-labelledby="topic-missed-title">
      <h2 id="topic-missed-title">Most often missed</h2>
      {topic.mostMissed.length === 0 ? (
        <p className="topic-quiet">{topic.sittings.length ? 'Nothing missed so far. Every point lit each time.' : 'The points you miss most show here after a sitting.'}</p>
      ) : (
        <ol>
          {topic.mostMissed.map(m => (
            <li key={m.point.id}>
              <span>{missedPointText(m.point)}</span>
              <small>{missedText(m)}</small>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

/** The points by heading, and tidying them. A save shows the server's answer at once. */
function Points({ topic, onSaved }: { topic: TopicFull; onSaved: (t: TopicFull) => void }) {
  const [tidy, setTidy] = useState(false)
  const [error, setError] = useState('')
  const tidyRef = useRef<HTMLButtonElement>(null)
  // After "Save the points" or "Cancel", focus goes back to "Tidy the points" rather than to the page.
  const backToTidy = useRef(false)
  useEffect(() => {
    if (tidy || !backToTidy.current) return
    backToTidy.current = false
    tidyRef.current?.focus()
  }, [tidy])
  const close = () => {
    backToTidy.current = true
    setTidy(false)
  }
  const save = async (points: Point[]) => {
    setError('')
    try {
      const saved = await api.put<TopicFull>(`/api/topics/${topic.id}`, { points })
      close()
      onSaved(saved)
    } catch (e) {
      setError(errorText(e))
    }
  }
  return (
    <section className="topic-panel topic-points" aria-labelledby="topic-points-title">
      <div className="topic-panel-head">
        <h2 id="topic-points-title">{topic.points.length === 1 ? '1 point' : `${topic.points.length} points`}</h2>
        {!tidy && <button ref={tidyRef} type="button" className="pill-glass topic-small" onClick={() => setTidy(true)}>Tidy the points</button>}
      </div>
      {tidy
        ? <PointTidy points={topic.points} saveLabel="Save the points" onSave={save} onCancel={() => { close(); setError('') }} />
        : <PointList points={topic.points} />}
      {error && <p className="topic-error" role="alert">{error}</p>}
    </section>
  )
}

function PointList({ points }: { points: Point[] }) {
  return (
    <div className="topic-pointlist">
      {group(points).map(([heading, ps]) => (
        <div key={heading} className="topic-group">
          <h3>{heading}</h3>
          <ul>{ps.map(p => <li key={p.id} data-kind={p.kind}>{pointText(p)}</li>)}</ul>
        </div>
      ))}
    </div>
  )
}

// ---------- deleting ----------

/** Deleting the topic, after asking: its sittings and history go with it. Refused, the reason takes the question's place
 * and "Close" the keyboard's focus, as removing a PDF does on a new topic. */
function Delete({ topic }: { topic: TopicFull }) {
  const { asking, busy, error, ask, keep, run, askRef, keepRef } = useAskFirst()
  const remove = () => run(async () => {
    await api.del(`/api/topics/${topic.id}`)
    navigate(`/sky?subject=${topic.subjectId}`, true)
  })

  if (!asking) {
    return (
      <div className="topic-delete">
        <button ref={askRef} type="button" className="topic-danger" onClick={ask}>
          <Trash2 size={17} aria-hidden="true" />Delete this topic
        </button>
      </div>
    )
  }
  return (
    <div className="topic-delete topic-asking" role="group" aria-labelledby={error ? 'topic-delete-error' : 'topic-delete-q'}>
      {/* Keyed, so the alert is a new element and is read out, not the question's paragraph changed. */}
      {error
        ? <p key="error" id="topic-delete-error" className="topic-error" role="alert">{error}</p>
        : <p key="ask" id="topic-delete-q"><b>Delete {topic.name}?</b> Its sittings and history go with it, and it can't be brought back.</p>}
      <div className="topic-delete-go">
        {!error && <button type="button" className="topic-danger topic-danger-go" disabled={busy} onClick={() => void remove()}>Delete it</button>}
        <button ref={keepRef} type="button" className="pill-glass" onClick={keep}>{error ? 'Close' : 'Keep it'}</button>
      </div>
    </div>
  )
}
