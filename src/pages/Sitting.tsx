import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Camera, Check, Eye, EyeOff, Lightbulb, Minus, RotateCcw, Send, Target, Timer, X } from 'lucide-react'
import { api } from '../lib/api'
import { navigate, query } from '../lib/router'
import { useStudyClock } from '../lib/clock'
import { clock, pct, scoreTone } from '../lib/format'
import { hintsFor } from '../lib/points'
import type { KeyFact, Mark, Mode, Point, RoundKind, Source, Subject, TopicFull } from '../lib/types'
import { group, Material } from '../components/Material'
import { SlideImage } from '../components/SlideImage'

type Data = { topic: TopicFull; subject: Subject; source: Source | null; keyFacts: KeyFact[] | null }
type Phase = 'read' | 'blank' | 'review' | 'result' | 'done'
type Round = { n: number; kind: RoundKind; ids: string[]; got: number; total: number; results: Record<string, Mark> }

export function SittingPage({ topicId, path }: { topicId: number; path: string }) {
  const q = query(path)
  const target = q.get('target') ? Number(q.get('target')) : null
  const [data, setData] = useState<Data | null>(null)
  const [sittingId, setSittingId] = useState<number | null>(null)
  const [mode, setMode] = useState<Mode>(q.get('mode') === 'paper' ? 'paper' : 'typed')
  const [phase, setPhase] = useState<Phase>(q.get('read') === '0' ? 'blank' : 'read')
  const [kind, setKind] = useState<RoundKind>('full')
  const [ids, setIds] = useState<string[]>([])
  const [attempt, setAttempt] = useState('')
  const [photo, setPhoto] = useState<{ name: string; url: string } | null>(null)
  const [rounds, setRounds] = useState<Round[]>([])
  const [confirmExit, setConfirmExit] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const timer = useStudyClock()
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    api.get<Data>(`/api/topics/${topicId}`).then(d => { setData(d); setIds(d.topic.points.map(p => p.id)) })
    api.post<{ id: number }>('/api/sittings', { topicId, target }).then(s => setSittingId(s.id))
  }, [topicId, target])

  // Reading counts as revising away from the keyboard: the idle question waits.
  useEffect(() => { timer.setAway(phase === 'read') }, [phase, timer.setAway])

  const n = rounds.length + 1
  const draftKey = sittingId ? `blank:draft:${sittingId}:${n}` : null
  useEffect(() => {
    if (!draftKey) return
    try { setAttempt(localStorage.getItem(draftKey) || '') } catch { /* private mode */ }
  }, [draftKey])
  const write = (v: string) => {
    setAttempt(v)
    try { if (draftKey) localStorage.setItem(draftKey, v) } catch { /* private mode */ }
  }

  if (!data) return <div className="focus"><div className="focus-loading"><span className="slide-loading" /></div></div>
  const { topic, subject, source, keyFacts } = data
  const points = topic.points.filter(p => ids.includes(p.id))
  const reached = target != null && rounds.some(r => r.kind === 'full' && r.got / r.total >= target / 100)
  const last = rounds[rounds.length - 1]
  const missedNow = last ? Object.entries(last.results).filter(([, v]) => v < 1).map(([id]) => id) : []

  const nextRound = (k: RoundKind, look: boolean) => {
    const next = k === 'missed' ? missedNow : topic.points.map(p => p.id)
    setKind(k)
    setIds(next)
    setAttempt('')
    setPhoto(null)
    setPhase(look ? 'read' : 'blank')
    window.scrollTo(0, 0)
  }

  const saveRound = async (results: Record<string, Mark>) => {
    if (!sittingId) return
    const r = await api.post<{ n: number; got: number; total: number }>(`/api/sittings/${sittingId}/rounds`, { kind, mode, attempt, photo: photo?.name ?? null, results })
    try { if (draftKey) localStorage.removeItem(draftKey) } catch { /* private mode */ }
    setRounds([...rounds, { n: r.n, kind, ids, got: r.got, total: r.total, results }])
    setPhase('result')
    window.scrollTo(0, 0)
  }

  const finish = async () => {
    const s = timer.stop()
    setSeconds(s)
    if (sittingId) await api.post(`/api/sittings/${sittingId}/end`, { seconds: s }).catch(() => {})
    setConfirmExit(false)
    if (!rounds.length) return navigate(`/topic/${topic.id}`)
    setPhase('done')
  }

  const label = kind === 'missed' ? 'Missed points' : kind === 'hints' ? 'With hints' : 'Full round'

  return (
    <div className={`focus phase-${phase}`} style={{ '--c': subject.colour } as React.CSSProperties}>
      <header className="focus-bar">
        <div className="focus-title">
          <span className="dot" />
          <strong>{topic.name}</strong>
          {(phase === 'read' || phase === 'blank' || phase === 'review') && <span className="round-tag">Round {n}{kind !== 'full' && ` · ${label}`}</span>}
          {target != null && <span className={`target-tag ${reached ? 'hit' : ''}`}><Target size={13} /> {target}%</span>}
        </div>
        <div className="focus-right">
          {phase !== 'done' && <span className="clock"><Timer size={14} /> {clock(timer.seconds)}</span>}
          {phase !== 'done' && <button className="icon ghost" aria-label="End the sitting" onClick={() => setConfirmExit(true)}><X size={18} /></button>}
        </div>
      </header>

      {phase === 'read' && (
        <div className="read">
          <p className="phase-hint"><Eye size={15} /> Read it properly. When you're ready, it disappears.</p>
          <Material source={source} keyFacts={keyFacts} selection={topic.selection} points={topic.points} only={kind === 'missed' ? new Set(ids) : undefined} />
          <div className="dock">
            <button className="btn primary big" onClick={() => setPhase('blank')}><EyeOff size={17} /> Hide it, I'm ready</button>
          </div>
        </div>
      )}

      {phase === 'blank' && (
        <BlankPhase mode={mode} setMode={setMode} kind={kind} points={points} attempt={attempt} write={write}
          photo={photo} setPhoto={setPhoto} setAway={timer.setAway} onCheck={() => setPhase('review')} />
      )}

      {phase === 'review' && (
        <Review points={points} source={source} attempt={attempt} photo={photo?.url ?? null} mode={mode} kind={kind} onSave={saveRound} />
      )}

      {phase === 'result' && last && (
        <Result rounds={rounds} target={target} reached={reached} missedCount={missedNow.length}
          onAgain={look => nextRound('full', look)} onMissed={look => nextRound('missed', look)} onHints={() => nextRound('hints', false)} onDone={finish} />
      )}

      {phase === 'done' && (
        <Done topic={topic} subject={subject} rounds={rounds} seconds={seconds} target={target} reached={reached} />
      )}

      {timer.asking != null && (
        <div className="modal-back">
          <div className="modal">
            <h3>Still revising?</h3>
            <p className="muted">Nothing's happened on this page for a while. The clock is still counting.</p>
            <div className="actions">
              <button className="btn" onClick={timer.stoppedEarlier}>I'd stopped, take that time off</button>
              <button className="btn primary" onClick={timer.stillHere}>Yes, still going</button>
            </div>
          </div>
        </div>
      )}

      {confirmExit && (
        <div className="modal-back" onClick={() => setConfirmExit(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h3>End this sitting?</h3>
            <p className="muted">{rounds.length ? `${rounds.length} ${rounds.length === 1 ? 'round is' : 'rounds are'} saved. This round's attempt isn't.` : 'Nothing has been marked yet, so nothing is saved.'}</p>
            <div className="actions">
              <button className="btn" onClick={() => setConfirmExit(false)}>Keep going</button>
              <button className="btn primary" onClick={finish}>End sitting</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------- the blank page ----------

function BlankPhase({ mode, setMode, kind, points, attempt, write, photo, setPhoto, setAway, onCheck }: {
  mode: Mode; setMode: (m: Mode) => void; kind: RoundKind; points: Point[]; attempt: string; write: (v: string) => void
  photo: { name: string; url: string } | null; setPhoto: (p: { name: string; url: string } | null) => void; setAway: (v: boolean) => void; onCheck: () => void
}) {
  const hints = hintsFor(points)
  const area = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (mode === 'typed') area.current?.focus() }, [mode])
  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(el.scrollHeight, 420)}px`
  }, [attempt, mode])
  const words = attempt.trim() ? attempt.trim().split(/\s+/).length : 0

  return (
    <div className="blank">
      <div className="blank-switch">
        <div className="seg">
          <button className={mode === 'typed' ? 'on' : ''} onClick={() => setMode('typed')}>Type it</button>
          <button className={mode === 'paper' ? 'on' : ''} onClick={() => setMode('paper')}>On paper</button>
        </div>
      </div>

      {(kind === 'hints' || kind === 'missed') && (
        <div className="hint-strip">
          {kind === 'hints' ? <><Lightbulb size={15} /> <span>Hints</span></> : <span>{points.length} missed {points.length === 1 ? 'point' : 'points'}, from</span>}
          {hints.map(h => <em key={h}>{h}</em>)}
        </div>
      )}

      {mode === 'typed' ? (
        <div className="sheet">
          <textarea ref={area} className="sheet-text" value={attempt} onChange={e => write(e.target.value)}
            placeholder="Write down everything you remember…" spellCheck={false} />
        </div>
      ) : (
        <PaperMode photo={photo} setPhoto={setPhoto} setAway={setAway} />
      )}

      <div className="dock">
        {mode === 'typed' && <span className="muted small">{words} {words === 1 ? 'word' : 'words'} · saved as you type</span>}
        <button className="btn primary big" disabled={mode === 'typed' && !words} onClick={onCheck}>Check it <ArrowRight size={17} /></button>
      </div>
    </div>
  )
}

function PaperMode({ photo, setPhoto, setAway }: { photo: { name: string; url: string } | null; setPhoto: (p: { name: string; url: string } | null) => void; setAway: (v: boolean) => void }) {
  const [length, setLength] = useState<number | null>(null)
  const [startAt, setStartAt] = useState(Date.now())
  const [now, setNow] = useState(Date.now())
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t) }, [])
  // Writing on paper is revising away from the screen: no idle question while it's on.
  useEffect(() => { setAway(true); return () => setAway(false) }, [setAway])

  const elapsed = (now - startAt) / 1000
  const left = length ? length * 60 - elapsed : null
  const over = left != null && left <= 0

  const take = async (file: File) => {
    setUploading(true)
    setError('')
    try {
      const blob = await shrink(file)
      const { file: name } = await api.upload<{ file: string }>('/api/uploads?kind=photo', blob, 'image/jpeg')
      setPhoto({ name, url: URL.createObjectURL(blob) })
    } catch (e) { setError((e as Error).message) } finally { setUploading(false) }
  }

  return (
    <div className="paper">
      <div className={`paper-clock ${over ? 'over' : ''}`}>
        {length && !over && <svg viewBox="0 0 100 100" className="paper-ring"><circle cx="50" cy="50" r="46" /><circle cx="50" cy="50" r="46" className="v" style={{ strokeDasharray: `${(left! / (length * 60)) * 289} 289` }} /></svg>}
        <strong>{left != null && !over ? clock(left) : clock(elapsed)}</strong>
        <small>{over ? "Time's up. Finish your thought, the clock keeps counting." : length ? 'left' : 'writing'}</small>
      </div>
      <div className="paper-lengths">
        <span className="muted small">Countdown</span>
        {[null, 5, 10, 15, 20].map(m => (
          <button key={m ?? 0} className={`chip ${length === m ? 'on' : ''}`} onClick={() => { setLength(m); setStartAt(Date.now()) }}>{m ? `${m} min` : 'Off'}</button>
        ))}
      </div>
      <div className="paper-photo">
        {photo ? (
          <div className="photo-preview">
            <img src={photo.url} alt="Your page" />
            <button className="link" onClick={() => setPhoto(null)}>Remove photo</button>
          </div>
        ) : (
          <button className="btn" disabled={uploading} onClick={() => input.current?.click()}>
            <Camera size={17} /> {uploading ? 'Uploading…' : 'Add a photo of your page (optional)'}
          </button>
        )}
        <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={e => { const f = e.target.files?.[0]; if (f) take(f); e.target.value = '' }} />
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  )
}

async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return new Promise((ok, bad) => canvas.toBlob(b => (b ? ok(b) : bad(new Error("Couldn't read that photo"))), 'image/jpeg', 0.85))
}

// ---------- review ----------

function Review({ points, source, attempt, photo, mode, kind, onSave }: {
  points: Point[]; source: Source | null; attempt: string; photo: string | null; mode: Mode; kind: RoundKind; onSave: (r: Record<string, Mark>) => void
}) {
  const [marks, setMarks] = useState<Record<string, Mark>>(() => Object.fromEntries(points.map(p => [p.id, 0 as Mark])))
  const [busy, setBusy] = useState(false)
  const got = Object.values(marks).reduce<number>((a, b) => a + b, 0)
  const total = points.length
  const set = (id: string, v: Mark) => setMarks(m => ({ ...m, [id]: v }))
  const groups = useMemo(() => group(points), [points])
  const pdfFile = source?.kind === 'pdf' ? source.content.file : null

  return (
    <div className="review">
      <section className="review-attempt">
        <h3>Your attempt</h3>
        {mode === 'paper'
          ? (photo ? <img className="attempt-photo" src={photo} alt="Your page" /> : <p className="muted">On paper. Have your page next to you.</p>)
          : <div className="attempt-text">{attempt}</div>}
      </section>
      <section className="review-material">
        <h3>Tick what you got <span className="muted small">Everything starts as missed</span></h3>
        {groups.map(([heading, ps]) => {
          const slide = ps[0].slide
          return (
            <div key={heading + ps[0].id} className="review-group">
              <h4>{heading}</h4>
              {pdfFile && slide != null && ps.some(p => p.kind === 'text') && <SlideImage file={pdfFile} index={slide} width={720} className="review-slide" />}
              {ps.map(p => p.kind === 'whole' ? (
                <div key={p.id} className="whole-point">
                  {pdfFile && p.slide != null ? <SlideImage file={pdfFile} index={p.slide} width={720} className="review-slide" /> : p.image && <img src={p.image} alt={p.text} />}
                  <div className="seg three">
                    <button className={marks[p.id] === 1 ? 'on good' : ''} onClick={() => set(p.id, 1)}><Check size={15} /> Got it</button>
                    <button className={marks[p.id] === 0.5 ? 'on fair' : ''} onClick={() => set(p.id, 0.5)}><Minus size={15} /> Partly</button>
                    <button className={marks[p.id] === 0 ? 'on weak' : ''} onClick={() => set(p.id, 0)}><X size={15} /> Missed</button>
                  </div>
                </div>
              ) : (
                <button key={p.id} className={`tick ${marks[p.id] === 1 ? 'on' : ''}`} onClick={() => set(p.id, marks[p.id] === 1 ? 0 : 1)}>
                  <span className="tick-box"><Check size={14} /></span>
                  <span>{p.text}</span>
                </button>
              ))}
            </div>
          )
        })}
      </section>
      <div className="dock review-dock">
        <div className="live-score">
          <div className="live-bar"><i className={`tone-${scoreTone(got / total)}`} style={{ width: `${(got / total) * 100}%` }} /></div>
          <span><strong>{got % 1 ? got.toFixed(1) : got}</strong> of {total}{kind !== 'missed' && <> · <strong>{pct(got / total)}</strong></>}</span>
        </div>
        <button className="btn primary big" disabled={busy} onClick={async () => { setBusy(true); try { await onSave(marks) } finally { setBusy(false) } }}>Save round</button>
      </div>
    </div>
  )
}

// ---------- after a round ----------

function Result({ rounds, target, reached, missedCount, onAgain, onMissed, onHints, onDone }: {
  rounds: Round[]; target: number | null; reached: boolean; missedCount: number
  onAgain: (look: boolean) => void; onMissed: (look: boolean) => void; onHints: () => void; onDone: () => void
}) {
  const [look, setLook] = useState(false)
  const last = rounds[rounds.length - 1]
  const score = last.got / last.total
  const shown = useCountUp(Math.round(score * 100))
  const justHit = target != null && last.kind === 'full' && score >= target / 100 && rounds.filter(r => r.kind === 'full' && r.got / r.total >= target / 100).length === 1
  const fullRounds = rounds.filter(r => r.kind === 'full').length

  return (
    <div className={`result ${justHit ? 'hit' : ''}`}>
      {justHit && <div className="burst" aria-hidden="true">{Array.from({ length: 18 }, (_, i) => <i key={i} style={{ '--i': i } as React.CSSProperties} />)}</div>}
      <p className="result-kind">{last.kind === 'missed' ? 'Missed points' : last.kind === 'hints' ? 'With hints' : `Round ${last.n}`}</p>
      {last.kind === 'missed'
        ? <h2 className={`result-score tone-${scoreTone(score)}`}>{last.got % 1 ? last.got.toFixed(1) : last.got}<span> of {last.total}</span></h2>
        : <h2 className={`result-score tone-${scoreTone(score)}`}>{shown}<span>%</span></h2>}
      <p className="result-line">
        {justHit ? `Target reached in ${fullRounds} ${fullRounds === 1 ? 'round' : 'rounds'}.`
          : last.kind === 'missed' ? 'of the points you missed last time.'
          : last.kind === 'hints' ? 'with the headings in front of you. Hinted rounds stay out of your scores.'
          : missedCount === 0 ? 'Everything. Clean sweep.' : `${missedCount} ${missedCount === 1 ? 'point' : 'points'} to go.`}
      </p>
      {target != null && !reached && <p className="target-line"><Target size={15} /> Going until a full round hits {target}%</p>}

      <div className="round-strip">
        {rounds.map(r => (
          <div key={r.n} className={`rs k-${r.kind} tone-${scoreTone(r.got / r.total)}`}>
            <div className="rs-bar"><i style={{ height: `${Math.max(4, (r.got / r.total) * 100)}%` }} /></div>
            <small>{r.kind === 'missed' ? `${r.got}/${r.total}` : pct(r.got / r.total)}</small>
            <small className="muted">{r.kind === 'full' ? `R${r.n}` : r.kind === 'hints' ? 'Hints' : 'Missed'}</small>
          </div>
        ))}
      </div>

      <div className="next-actions">
        <button className="btn primary big" onClick={() => onAgain(look)}><RotateCcw size={17} /> Go again</button>
        {missedCount > 0 && <button className="btn big" onClick={() => onMissed(look)}>Go again on the {missedCount} missed</button>}
        <button className="btn big" onClick={onHints}><Lightbulb size={17} /> Hints round</button>
      </div>
      <label className="look"><input type="checkbox" checked={look} onChange={e => setLook(e.target.checked)} /> Look at the material again first</label>
      <button className="link done-link" onClick={onDone}>I'm done for now</button>
    </div>
  )
}

function useCountUp(to: number) {
  const [v, setV] = useState(0)
  useEffect(() => {
    let raf = 0
    const t0 = performance.now()
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 700)
      setV(Math.round(to * (1 - Math.pow(1 - k, 3))))
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [to])
  return v
}

// ---------- the end ----------

// A missed point as a card: the heading and the opening words as the cue, the whole point on the back.
function cardFront(p: Point) {
  const words = p.text.split(/\s+/)
  const cue = words.length > 6 ? `${words.slice(0, Math.min(5, Math.ceil(words.length / 3))).join(' ')}…` : 'complete this point'
  return `${p.heading}: ${cue}`
}

function Done({ topic, subject, rounds, seconds, target, reached }: { topic: TopicFull; subject: Subject; rounds: Round[]; seconds: number; target: number | null; reached: boolean }) {
  const full = rounds.filter(r => r.kind === 'full')
  const cold = full[0] ? full[0].got / full[0].total : null
  const best = full.length ? Math.max(...full.map(r => r.got / r.total)) : null
  // Points still missed: missed in the last round that marked them.
  const latest = new Map<string, Mark>()
  for (const r of rounds) for (const [id, v] of Object.entries(r.results)) latest.set(id, v)
  const missed = topic.points.filter(p => (latest.get(p.id) ?? 1) < 1 && p.kind === 'text')
  const [cards, setCards] = useState(() => missed.map(p => ({ id: p.id, on: true, front: cardFront(p), back: p.text })))
  const [sent, setSent] = useState<string | null>(null)
  const [showCards, setShowCards] = useState(false)

  const send = async () => {
    const chosen = cards.filter(c => c.on && c.front.trim() && c.back.trim())
    const r = await api.post<{ sent: number; deck: string }>('/api/cards', { subjectId: subject.id, cards: chosen.map(c => ({ front: c.front, back: c.back })) })
    setSent(`${r.sent} ${r.sent === 1 ? 'card' : 'cards'} sent to your ${r.deck} deck in GetFlashed.`)
    setShowCards(false)
  }

  return (
    <div className="finish">
      <h2>Sitting done</h2>
      <div className="finish-stats">
        <div><small className="muted">Cold</small><strong className={`tone-${scoreTone(cold)}`}>{pct(cold)}</strong></div>
        <div><small className="muted">Best</small><strong className={`tone-${scoreTone(best)}`}>{pct(best)}</strong></div>
        <div><small className="muted">Rounds</small><strong>{rounds.length}</strong></div>
        <div><small className="muted">Time</small><strong>{clock(seconds)}</strong></div>
      </div>
      {target != null && <p className={`target-line ${reached ? 'hit' : ''}`}><Target size={15} /> {reached ? `Hit your ${target}% target.` : `${target}% target not reached this time.`}</p>}
      <p className="muted small">{clock(seconds)} added to {subject.code} in Tidal.</p>

      {missed.length > 0 && !sent && !showCards && (
        <button className="btn big" onClick={() => setShowCards(true)}><Send size={16} /> Turn {missed.length} missed {missed.length === 1 ? 'point' : 'points'} into GetFlashed cards</button>
      )}
      {sent && <p className="sent"><Check size={16} /> {sent}</p>}
      {showCards && (
        <div className="card-drafts">
          <p className="muted small">Edit them if you like. They go to your {subject.code} deck.</p>
          {cards.map((c, i) => (
            <div key={c.id} className={`draft ${c.on ? '' : 'off'}`}>
              <input type="checkbox" checked={c.on} onChange={e => setCards(cards.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />
              <div className="draft-fields">
                <textarea rows={2} value={c.front} onChange={e => setCards(cards.map((x, j) => (j === i ? { ...x, front: e.target.value } : x)))} />
                <textarea rows={2} value={c.back} onChange={e => setCards(cards.map((x, j) => (j === i ? { ...x, back: e.target.value } : x)))} />
              </div>
            </div>
          ))}
          <div className="actions">
            <button className="btn" onClick={() => setShowCards(false)}>Not now</button>
            <button className="btn primary" disabled={!cards.some(c => c.on)} onClick={send}>Send {cards.filter(c => c.on).length}</button>
          </div>
        </div>
      )}
      <div className="actions center">
        <button className="btn" onClick={() => navigate(`/topic/${topic.id}`)}>See the topic</button>
        <button className="btn primary" onClick={() => navigate('/')}>Back to topics</button>
      </div>
    </div>
  )
}
