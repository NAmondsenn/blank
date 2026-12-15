import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { ArrowLeft, Check, Merge, PenLine, Trash2, X } from 'lucide-react'
import { ApiError, api, errorText } from '../lib/api'
import { Link, navigate } from '../lib/router'
import { SOURCE_LABEL } from '../lib/format'
import { useSize } from '../lib/hooks'
import { agoText, countdownText, readableColour, stageLabel, verbFor } from '../lib/sky'
import { NAME_MAX, lifeChart, litBeforeWindow, missedPointText, missedText, openSittingWords, pointText, sittingWords } from '../lib/topic'
import type { Point, Sitting, TopicData, TopicFull } from '../lib/types'
import { group } from '../components/Material'
import { subjectLine } from '../components/stars/SkyCard'
import { StarMark } from '../components/stars/Star'
import './topic.css'

// A star's own page: the star large in its stage, its name, constellation and countdown, and the one thing to do (or
// "Carry on" a sitting still open, ruling R23); its life over the last 60 days; its sittings; the points it misses most;
// its points, which can be tidied; renaming it and deleting it.

const SHOWN_SITTINGS = 8
const UNKNOWN_COLOUR = '#a3a8cf'

export function TopicPage({ id }: { id: number }) {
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
        <h1>This star isn't in your sky</h1>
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
            <h1>The star didn't open</h1>
            <p role="alert">{error}</p>
            <button type="button" className="pill-glass" onClick={load}>Try again</button>
          </>
        ) : <p className="topic-loading">Opening the star…</p>}
      </main>
    )
  }
  return <TopicView data={data} onChange={setData} onReload={load} />
}

function TopicView({ data, onChange, onReload }: { data: TopicData; onChange: (d: TopicData) => void; onReload: () => void }) {
  const { topic, subject, star, open } = data
  const now = useMemo(() => Date.now(), [data])
  const colour = subject?.colour ?? UNKNOWN_COLOUR
  const sky = `/sky?subject=${topic.subjectId}&star=${topic.id}`
  const facts = [
    SOURCE_LABEL[topic.sourceKind],
    topic.pointCount === 1 ? '1 point' : `${topic.pointCount} points`,
    topic.stats.lastTested ? `Tested ${agoText(topic.stats.lastTested, now)}` : 'Not tested yet',
  ].filter(Boolean).join(' · ')

  return (
    <main className="topic" style={{ '--c': colour } as CSSProperties}>
      <Link className="pill-glass topic-back" to={sky}><ArrowLeft size={18} aria-hidden="true" />Your sky</Link>
      <section className="topic-hero" data-stage={star.stage} aria-labelledby="topic-name">
        <div className="topic-star" aria-hidden="true">
          <svg viewBox="-64 -64 128 128" focusable="false">
            <StarMark stage={star.stage} x={0} y={0} fade={star.fade} life={star.life} tint={colour} seed={topic.id} />
          </svg>
        </div>
        <div className="topic-lead">
          {subject && <p className="topic-con" style={{ color: readableColour(colour) }}><i aria-hidden="true" />{subjectLine(subject)}</p>}
          <Name topic={topic} onRenamed={t => onChange({ ...data, topic: { ...topic, ...t } })} />
          <p className="topic-stage"><span><i aria-hidden="true" />{stageLabel(star.stage)}</span></p>
          <p className="topic-countdown">{countdownText(star, now)}</p>
          <p className="topic-facts">{facts}</p>
          <div className="topic-go">
            <Link className="pill" to={`/sit/${topic.id}`}>{open ? 'Carry on' : verbFor(star.stage)}</Link>
          </div>
        </div>
      </section>

      <LifePanel data={data} />

      <div className="topic-grid">
        <Sittings sittings={topic.sittings} open={open} verb={verbFor(star.stage)} />
        <MostMissed topic={topic} />
      </div>

      <Points topic={topic} onSaved={onReload} />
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
        <button ref={renameRef} type="button" className="topic-icon" aria-label="Rename this star" title="Rename" onClick={() => { setValue(topic.name); setEditing(true) }}>
          <PenLine size={18} aria-hidden="true" />
        </button>
      </div>
    )
  }
  return (
    <form className="topic-rename" onSubmit={e => { e.preventDefault(); void save() }}>
      <h1 id="topic-name" className="sr-only">{topic.name}</h1>
      <label className="sr-only" htmlFor="topic-name-field">The star's name</label>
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
  const narrow = width > 0 && width < 520
  const height = narrow ? 190 : 240
  const now = life.length ? life[life.length - 1].at : Date.now()
  const chart = width
    ? lifeChart(life, { now, box: { width, height, top: 10, right: narrow ? 74 : 92, bottom: 30, left: 0 }, litBefore: litBeforeWindow(life, counted), ticks: narrow ? 3 : 5 })
    : null
  const plotW = width - (narrow ? 74 : 92)
  const lit = !!chart?.line
  const said = lit
    ? `Its life over the last 60 days: ${chart!.jumps.length === 1 ? '1 sitting' : `${chart!.jumps.length} sittings`} counted, and it is ${stageLabel(star.stage).toLowerCase()} now.`
    : 'Its life over the last 60 days: not lit yet.'

  return (
    <section className="topic-panel topic-life" aria-labelledby="topic-life-title">
      <h2 id="topic-life-title">Its life, the last 60 days</h2>
      <div className="topic-chart" ref={ref}>
        {chart && (
          <svg width={width} height={height} role="img" aria-label={said} focusable="false">
            {chart.bands.map(b => (
              <g key={b.stage} data-stage={b.stage} className="topic-band">
                <rect x={0} y={b.y} width={plotW} height={b.h} />
                <line x1={0} x2={plotW} y1={b.y} y2={b.y} />
                <text x={plotW + 12} y={b.y + b.h / 2}>{b.label}</text>
              </g>
            ))}
            <line className="topic-axis" x1={0} x2={plotW} y1={height - 30} y2={height - 30} />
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

/** The sittings, newest first: the open one under way (ruling R23), then each with its day, first and best full round,
 * rounds and time. */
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
            <tr><th scope="col">Day</th><th scope="col">Cold</th><th scope="col">Best</th><th scope="col">Rounds</th><th scope="col">Time</th></tr>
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

function SittingRow({ sitting }: { sitting: Sitting }) {
  const w = sittingWords(sitting)
  const hintsOnly = sitting.rounds.every(r => r.kind === 'hints')
  return (
    <tr>
      <th scope="row">{w.date}</th>
      {w.cold != null && w.best != null
        ? <><td>{w.cold}</td><td>{w.best}</td></>
        : <td colSpan={2} className="topic-dim">{hintsOnly ? 'Hint rounds only' : 'No full round'}</td>}
      <td>{w.rounds}</td>
      <td>{w.time}</td>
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

function Points({ topic, onSaved }: { topic: TopicFull; onSaved: () => void }) {
  const [tidy, setTidy] = useState(false)
  const [error, setError] = useState('')
  const save = async (points: Point[]) => {
    setError('')
    try {
      await api.put<TopicFull>(`/api/topics/${topic.id}`, { points })
      setTidy(false)
      onSaved()
    } catch (e) {
      setError(errorText(e))
    }
  }
  return (
    <section className="topic-panel topic-points" aria-labelledby="topic-points-title">
      <div className="topic-panel-head">
        <h2 id="topic-points-title">{topic.points.length === 1 ? '1 point' : `${topic.points.length} points`}</h2>
        {!tidy && <button type="button" className="pill-glass topic-small" onClick={() => setTidy(true)}>Tidy the points</button>}
      </div>
      {tidy
        ? <PointTidy points={topic.points} saveLabel="Save the points" onSave={save} onCancel={() => { setTidy(false); setError('') }} />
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

/** Tidying points: edit one, join it with the next, or remove it. Used here and by a new star before it is added. */
export function PointTidy({ points, onSave, onCancel, saveLabel = 'Save the points' }: {
  points: Point[]; onSave: (p: Point[]) => void; onCancel?: () => void; saveLabel?: string
}) {
  const [list, setList] = useState(points)
  const update = (i: number, text: string) => setList(l => l.map((p, j) => (j === i ? { ...p, text } : p)))
  const removeAt = (i: number) => setList(l => l.filter((_, j) => j !== i))
  const joinable = (i: number) => {
    const a = list[i]
    const b = list[i + 1]
    return !!b && a.kind === 'text' && b.kind === 'text'
  }
  const joinNext = (i: number) => setList(l => {
    const a = l[i]
    const b = l[i + 1]
    if (!b || a.kind === 'whole' || b.kind === 'whole') return l
    return [...l.slice(0, i), { ...a, text: `${a.text} ${b.text}` }, ...l.slice(i + 2)]
  })
  const kept = list.filter(p => p.kind === 'whole' || p.text.trim())
  return (
    <div className="tidy">
      <p className="tidy-say">Edit a point, join it with the one below, or remove it.</p>
      {list.map((p, i) => {
        const newHeading = i === 0 || list[i - 1].heading !== p.heading
        return (
          <div key={p.id}>
            {newHeading && <h3 className="tidy-heading">{p.heading}</h3>}
            <div className="tidy-row" data-kind={p.kind}>
              {p.kind === 'whole'
                ? <span className="tidy-whole">{pointText(p)}</span>
                : <textarea rows={2} value={p.text} aria-label={`Point ${i + 1}`} onChange={e => update(i, e.target.value)} />}
              <button type="button" className="topic-icon" aria-label={`Join point ${i + 1} with the next`} title="Join with the next point" disabled={!joinable(i)} onClick={() => joinNext(i)}>
                <Merge size={17} aria-hidden="true" />
              </button>
              <button type="button" className="topic-icon" aria-label={`Remove point ${i + 1}`} title="Remove" onClick={() => removeAt(i)}>
                <X size={17} aria-hidden="true" />
              </button>
            </div>
          </div>
        )
      })}
      <div className="tidy-go">
        <button type="button" className="pill" disabled={!kept.length} onClick={() => onSave(kept)}><Check size={18} aria-hidden="true" />{saveLabel}</button>
        {onCancel && <button type="button" className="pill-glass" onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  )
}

// ---------- deleting ----------

/** Deleting the star, after asking: its sittings and history go with it. */
function Delete({ topic }: { topic: TopicFull }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const keepRef = useRef<HTMLButtonElement>(null)
  const askRef = useRef<HTMLButtonElement>(null)
  const wasAsking = useRef(false)

  useEffect(() => {
    if (asking) keepRef.current?.focus()
    else if (wasAsking.current) askRef.current?.focus()
    wasAsking.current = asking
  }, [asking])

  const remove = async () => {
    setBusy(true)
    setError('')
    try {
      await api.del(`/api/topics/${topic.id}`)
      navigate(`/sky?subject=${topic.subjectId}`, true)
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  if (!asking) {
    return (
      <div className="topic-delete">
        <button ref={askRef} type="button" className="topic-danger" onClick={() => setAsking(true)}>
          <Trash2 size={17} aria-hidden="true" />Delete this star
        </button>
      </div>
    )
  }
  return (
    <div className="topic-delete topic-asking" role="group" aria-labelledby="topic-delete-q">
      <p id="topic-delete-q"><b>Delete {topic.name}?</b> Its sittings and history go with it, and it can't be brought back.</p>
      <div className="topic-delete-go">
        <button type="button" className="topic-danger topic-danger-go" disabled={busy} onClick={remove}>Delete it</button>
        <button ref={keepRef} type="button" className="pill-glass" onClick={() => setAsking(false)}>Keep it</button>
      </div>
      {error && <p className="topic-error" role="alert">{error}</p>}
    </div>
  )
}
