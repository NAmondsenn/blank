import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { gotOf, litSpoken, litText, markOfKey, markRange, nextMark } from '../../lib/sitting'
import type { Mark, Point } from '../../lib/types'
import { group } from '../../components/Material'
import { SlideImage } from '../../components/SlideImage'
import { useMedia } from '../../lib/hooks'
import { LitStar } from './Controls'
import type { Sitting } from './useSitting'

// Step 4, mark: the user's attempt beside the points (above them on a phone, folded), each point with a small star in place of
// a tick box. A tap lights it (got); a whole slide or picture also takes partly, half lit; what the user missed stays dim. A
// shift-click marks the run from the last point marked. Keys: the arrows move between points, Space lights or dims
// (Shift and Space marks a run), G lights, M dims, P half lights a whole slide.

const STATE: Record<Mark, string> = { 1: 'Got it', 0.5: 'Partly', 0: 'Missed' }

export function MarkStep({ s }: { s: Sitting }) {
  const { data, ids, marks, setMarks } = s
  const points = useMemo(() => data.topic.points.filter(p => ids.includes(p.id)), [data.topic.points, ids])
  const order = useMemo(() => points.map(p => p.id), [points])
  const kinds = useMemo(() => Object.fromEntries(points.map(p => [p.id, p.kind])) as Record<string, Point['kind']>, [points])
  const groups = useMemo(() => group(points), [points])
  const pdf = data.source?.kind === 'pdf' ? data.source.content.file : null
  const anchor = useRef<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const keysId = useId()
  const fine = useMedia('(hover: hover) and (pointer: fine)')
  const whole = points.some(p => p.kind === 'whole')
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])

  const markOf = (id: string): Mark => marks[id] ?? 0
  const set = (id: string, mark: Mark, run: boolean) => {
    const from = anchor.current
    setMarks(m => (run && from ? markRange(order, kinds, m, from, id, mark) : { ...m, [id]: mark }))
    anchor.current = id
  }
  const onClick = (p: Point, e: MouseEvent) => set(p.id, nextMark(p.kind, markOf(p.id)), e.shiftKey)
  // A shift-click would also stretch a text selection across the list.
  const onMouseDown = (e: MouseEvent) => { if (e.shiftKey) e.preventDefault() }
  const onKeyDown = (p: Point, e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const toggles = [...(list.current?.querySelectorAll<HTMLButtonElement>('[data-point]') ?? [])]
    const at = toggles.indexOf(e.currentTarget)
    const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? toggles.length - 1 : null
    if (to != null) {
      e.preventDefault()
      toggles[Math.max(0, Math.min(toggles.length - 1, to))]?.focus()
      return
    }
    if (e.key === ' ' && e.shiftKey) {
      e.preventDefault()
      set(p.id, nextMark(p.kind, markOf(p.id)), true)
      return
    }
    const mark = markOfKey(e.key, p.kind)
    if (mark != null) {
      e.preventDefault()
      set(p.id, mark, e.shiftKey)
    }
  }

  const toggle = (p: Point) => {
    const mark = markOf(p.id)
    return (
      <button
        type="button"
        role="checkbox"
        aria-checked={mark === 1 ? true : mark === 0.5 ? 'mixed' : false}
        className={`sit-point${p.kind === 'whole' ? ' sit-point-whole' : ''}`}
        data-mark={mark}
        data-point={p.id}
        onClick={e => onClick(p, e)}
        onMouseDown={onMouseDown}
        onKeyDown={e => onKeyDown(p, e)}
      >
        <LitStar mark={mark} />
        <span className="sit-point-text">{p.text}</span>
        {/* Said once, by aria-checked; the word is for the eye. */}
        {p.kind === 'whole' && <span className="sit-point-state" aria-hidden="true">{STATE[mark]}</span>}
      </button>
    )
  }

  return (
    <main className="sit-main sit-mark">
      <Attempt s={s} />
      <section className="sit-points" aria-labelledby="sit-points-title">
        <h2 id="sit-points-title" className="sit-step" ref={heading} tabIndex={-1}>Light what you got</h2>
        <p className="sit-lead" id={keysId}>
          Everything starts dim. {fine ? 'Shift-click lights a run of points.' : 'Tap a star to light it.'}
          {whole && ' A slide or picture can be half lit.'}
          {fine && <span className="sit-keys"> Keys: arrows move, Space or G lights, M dims{whole ? ', P half lights' : ''}.</span>}
        </p>
        {/* The help is said once, as focus comes into the list, not again at every point. */}
        <div className="sit-groups" ref={list} role="group" aria-labelledby="sit-points-title" aria-describedby={keysId}>
          {groups.map(([heading, ps]) => {
            const slide = ps[0].slide
            return (
              <section key={heading + ps[0].id} className="sit-group">
                <h3>{heading}</h3>
                {pdf && slide != null && ps.some(p => p.kind === 'text') && <SlideImage file={pdf} index={slide} width={720} className="sit-group-slide" />}
                {ps.map(p => p.kind === 'whole' ? (
                  <div key={p.id} className="sit-whole">
                    {pdf && p.slide != null ? <SlideImage file={pdf} index={p.slide} width={720} /> : p.image && <img src={p.image} alt={p.text} />}
                    {toggle(p)}
                  </div>
                ) : <div key={p.id}>{toggle(p)}</div>)}
              </section>
            )
          })}
        </div>
      </section>
    </main>
  )
}

/** The user's attempt: the words the user typed, or the photo of the user's page. On a phone it sits above the points, folded to a few lines. */
function Attempt({ s }: { s: Sitting }) {
  const [open, setOpen] = useState(false)
  const [long, setLong] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  const stacked = useMedia('(max-width: 899px)')
  // Whether it runs past its folded height: read again as it lays out (fonts, a photo loading, a turned phone).
  useLayoutEffect(() => {
    const el = body.current
    if (!el || !stacked) {
      setLong(false)
      return
    }
    const read = () => setLong(el.scrollHeight > el.clientHeight + 2)
    read()
    const watch = new ResizeObserver(read)
    watch.observe(el)
    if (el.firstElementChild) watch.observe(el.firstElementChild)
    return () => watch.disconnect()
  }, [stacked, s.attempt, s.photo])
  return (
    <section className="sit-attempt" aria-labelledby="sit-attempt-title" data-open={open || !stacked || undefined} data-long={long || undefined}>
      <h3 id="sit-attempt-title">Your attempt</h3>
      <div className="sit-attempt-body" ref={body}>
        {s.mode === 'paper'
          ? (s.photo ? <img className="sit-attempt-photo" src={s.photo.url} alt="Your page" /> : <p className="sit-attempt-none">On paper. Have your page next to you.</p>)
          : <p className="sit-attempt-text">{s.attempt}</p>}
      </div>
      {stacked && (long || open) && (
        <button type="button" className="sit-link sit-fold" aria-expanded={open} onClick={() => setOpen(o => !o)}>
          {open ? 'Fold it away' : 'Show all of it'}
        </button>
      )}
    </section>
  )
}

/** The mark dock: the running count, and "Score this round". Signed out meanwhile, it offers to sign in again: the
 * marks and the attempt are kept, so the sitting carries on from here afterwards. */
export function MarkDock({ s }: { s: Sitting }) {
  const total = s.ids.length
  const got = gotOf(Object.fromEntries(s.ids.map(id => [id, s.marks[id] ?? 0])))
  return (
    <div className="sit-dock sit-dock-mark">
      <div className="sit-lit">
        <strong aria-hidden="true">{litText(got, total)}</strong>
        <span className="sr-only" aria-live="polite">{litSpoken(got, total)}</span>
        <span className="sit-lit-bar" aria-hidden="true"><i style={{ width: `${total ? (got / total) * 100 : 0}%` }} /></span>
      </div>
      {s.saving.error && (
        <p className="sit-error" role="alert">
          The round wasn't saved. {s.saving.error}
          {s.saving.status === 401 && <> <a className="sit-signin" href={`/sit/${s.data.topic.id}`}>Sign in again</a></>}
        </p>
      )}
      <button type="button" className="pill sit-go" disabled={s.saving.busy} onClick={s.saveRound}>{s.saving.busy ? 'Scoring…' : 'Score this round'}</button>
    </div>
  )
}
