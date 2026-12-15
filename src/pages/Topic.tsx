import { useEffect, useState } from 'react'
import { ArrowLeft, Check, FileText, Merge, PenLine, Play, Target, Trash2, X } from 'lucide-react'
import { api, errorText } from '../lib/api'
import { navigate } from '../lib/router'
import { ago, clock, dateShort, pct, scoreTone, SOURCE_LABEL } from '../lib/format'
import type { Point, Subject, TopicFull } from '../lib/types'
import { Ring } from '../components/Ring'
import { ScoreChart } from '../components/Chart'
import { group } from '../components/Material'

type TopicData = { topic: TopicFull; subject: Subject }

export function TopicPage({ id }: { id: number }) {
  const [data, setData] = useState<TopicData | null>(null)
  const [error, setError] = useState('')
  const [readFirst, setReadFirst] = useState(true)
  const [until, setUntil] = useState(false)
  const [target, setTarget] = useState(90)
  const [mode, setMode] = useState<'typed' | 'paper'>('typed')
  const [tidy, setTidy] = useState(false)
  const [renaming, setRenaming] = useState(false)

  useEffect(() => { api.get<TopicData>(`/api/topics/${id}`).then(setData).catch(e => setError(errorText(e))) }, [id])

  if (error) return <div className="empty-state">{error}</div>
  if (!data) return <div className="skeleton hero-sk" />
  const { topic, subject } = data

  const start = () => {
    const q = new URLSearchParams({ read: readFirst ? '1' : '0', mode })
    if (until) q.set('target', String(target))
    navigate(`/sit/${topic.id}?${q}`)
  }
  const rename = async (name: string) => {
    setRenaming(false)
    if (!name.trim() || name === topic.name) return
    const t = await api.put<TopicFull>(`/api/topics/${topic.id}`, { name })
    setData({ ...data, topic: { ...topic, ...t } })
  }
  const remove = async () => {
    if (!confirm(`Delete "${topic.name}" and its history?`)) return
    await api.del(`/api/topics/${topic.id}`)
    navigate('/')
  }

  return (
    <div className="topic-page" style={{ '--c': subject.colour } as React.CSSProperties}>
      <button className="back" onClick={() => navigate('/')}><ArrowLeft size={17} /> Topics</button>
      <header className="topic-head">
        <div className="topic-title">
          <span className="subject-chip"><span className="dot" />{subject.code}</span>
          {renaming
            ? <input className="rename" autoFocus defaultValue={topic.name} onBlur={e => rename(e.target.value)} onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            : <h1 onClick={() => setRenaming(true)} title="Rename">{topic.name}</h1>}
          <p className="muted">{SOURCE_LABEL[topic.sourceKind]} · {topic.pointCount} points · {ago(topic.stats.lastTested)}</p>
        </div>
      </header>

      <div className="topic-layout">
        <section className="card start-card">
          <h2>Start a sitting</h2>
          <div className="option">
            <div><strong>Read it first</strong><small>See the material, then it disappears.</small></div>
            <Toggle on={readFirst} set={setReadFirst} />
          </div>
          <div className="option">
            <div><strong>Your attempt</strong><small>Type it here, or write on paper.</small></div>
            <div className="seg">
              <button className={mode === 'typed' ? 'on' : ''} onClick={() => setMode('typed')}><FileText size={15} /> Typed</button>
              <button className={mode === 'paper' ? 'on' : ''} onClick={() => setMode('paper')}><PenLine size={15} /> Paper</button>
            </div>
          </div>
          <div className="option">
            <div><strong>Go until</strong><small>Keep going until a full round reaches your target.</small></div>
            <Toggle on={until} set={setUntil} />
          </div>
          {until && (
            <div className="target">
              <Target size={16} />
              <input type="range" min={50} max={100} step={5} value={target} onChange={e => setTarget(Number(e.target.value))} />
              <strong>{target}%</strong>
            </div>
          )}
          <button className="btn primary big wide" onClick={start}><Play size={17} fill="currentColor" /> Start</button>
        </section>

        <section className="card score-card">
          <div className="score-row">
            <div className="score-big">
              <Ring value={topic.stats.latest} size={92} stroke={8} />
              <div><small className="muted">Last cold score</small><strong>{pct(topic.stats.latest)}</strong></div>
            </div>
            <div className="score-mini"><small className="muted">Best</small><strong>{pct(topic.stats.best)}</strong></div>
            <div className="score-mini"><small className="muted">Sittings</small><strong>{topic.sittings.length}</strong></div>
          </div>
          <ScoreChart history={topic.stats.history.map(h => ({ ...h }))} />
          {topic.stats.history.length > 1 && <div className="legend"><span className="l-cold" /> First full round <span className="l-best" /> Best full round</div>}
        </section>

        {topic.mostMissed.length > 0 && (
          <section className="card missed-card">
            <h2>Most often missed</h2>
            <ol className="missed-list">
              {topic.mostMissed.map(m => (
                <li key={m.point.id}>
                  <span className="missed-text">{m.point.kind === 'whole' ? `${m.point.heading} (whole slide)` : m.point.text}</span>
                  <span className="missed-count">{Math.round(m.missed)} of {m.seen}</span>
                </li>
              ))}
            </ol>
          </section>
        )}

        <section className="card sittings-card">
          <h2>Sittings</h2>
          {topic.sittings.length === 0 && <p className="muted">No sittings yet. Your first one sets the baseline.</p>}
          {topic.sittings.map(s => (
            <div key={s.id} className="sitting-row">
              <div className="sitting-when"><strong>{dateShort(s.started)}</strong><small className="muted">{clock(s.seconds)}</small></div>
              <div className="round-bars">
                {s.rounds.map(r => (
                  <span key={r.n} className={`rbar k-${r.kind} tone-${scoreTone(r.got / r.total)}`} title={`Round ${r.n}: ${r.kind === 'missed' ? `${r.got} of ${r.total} missed points` : pct(r.got / r.total)}${r.kind === 'hints' ? ' with hints' : ''}`}>
                    <i style={{ height: `${Math.max(6, (r.got / r.total) * 100)}%` }} />
                  </span>
                ))}
              </div>
              <div className="sitting-scores">
                <span>Cold <strong>{pct(s.cold)}</strong></span>
                <span>Best <strong>{pct(s.best)}</strong></span>
              </div>
            </div>
          ))}
        </section>

        <section className="card points-card">
          <div className="points-head">
            <h2>Points</h2>
            <button className="link" onClick={() => setTidy(!tidy)}>{tidy ? 'Done' : 'Tidy points'}</button>
          </div>
          {tidy
            ? <PointTidy points={topic.points} onSave={async pts => {
              const t = await api.put<TopicFull>(`/api/topics/${topic.id}`, { points: pts })
              setData({ ...data, topic: { ...topic, ...t } })
              setTidy(false)
            }} />
            : <PointList points={topic.points} />}
        </section>
      </div>
      <button className="link danger delete-topic" onClick={remove}><Trash2 size={15} /> Delete topic</button>
    </div>
  )
}

function Toggle({ on, set }: { on: boolean; set: (v: boolean) => void }) {
  return <button role="switch" aria-checked={on} className={`toggle ${on ? 'on' : ''}`} onClick={() => set(!on)}><i /></button>
}

function PointList({ points }: { points: Point[] }) {
  return (
    <div className="point-list">
      {group(points).map(([h, ps]) => (
        <div key={h} className="point-group">
          <h4>{h}</h4>
          {ps.map(p => <div key={p.id} className={`point-line ${p.kind}`}>{p.kind === 'whole' ? (p.slide != null ? 'Whole slide' : `Picture: ${p.text}`) : p.text}</div>)}
        </div>
      ))}
    </div>
  )
}

export function PointTidy({ points, onSave, saveLabel = 'Save points' }: { points: Point[]; onSave: (p: Point[]) => void; saveLabel?: string }) {
  const [list, setList] = useState(points)
  const update = (i: number, text: string) => setList(l => l.map((p, j) => (j === i ? { ...p, text } : p)))
  const removeAt = (i: number) => setList(l => l.filter((_, j) => j !== i))
  const mergeNext = (i: number) => setList(l => {
    const a = l[i], b = l[i + 1]
    if (!b || a.kind === 'whole' || b.kind === 'whole') return l
    return [...l.slice(0, i), { ...a, text: `${a.text} ${b.text}` }, ...l.slice(i + 2)]
  })
  return (
    <div className="tidy">
      <p className="muted small">Edit a point, join it with the one below, or remove it. Blank remembers.</p>
      {list.map((p, i) => {
        const newHeading = i === 0 || list[i - 1].heading !== p.heading
        return (
          <div key={p.id}>
            {newHeading && <h4>{p.heading}</h4>}
            <div className={`tidy-row ${p.kind}`}>
              {p.kind === 'whole'
                ? <span className="tidy-whole">{p.slide != null ? `Whole slide ${p.slide + 1}` : `Picture: ${p.text}`}</span>
                : <textarea rows={1} value={p.text} onChange={e => update(i, e.target.value)} />}
              <button className="icon" title="Join with the next point" disabled={p.kind === 'whole' || !list[i + 1] || list[i + 1].kind === 'whole'} onClick={() => mergeNext(i)}><Merge size={15} /></button>
              <button className="icon" title="Remove" onClick={() => removeAt(i)}><X size={15} /></button>
            </div>
          </div>
        )
      })}
      <button className="btn primary" disabled={!list.length} onClick={() => onSave(list.filter(p => p.text.trim()))}><Check size={16} /> {saveLabel}</button>
    </div>
  )
}
