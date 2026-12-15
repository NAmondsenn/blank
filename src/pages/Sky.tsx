import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import { ChevronLeft, X } from 'lucide-react'
import { api } from '../lib/api'
import { Link, navigate, query } from '../lib/router'
import { useMedia } from '../lib/hooks'
import {
  agoText, countdownText, countsText, examText, needYou, nextStar, readableColour, skyCountText, skyCounts, stageLabel, verbFor,
} from '../lib/sky'
import type { Inset, SkyCounts } from '../lib/sky'
import type { SkyData, SkyStar, Stage, Subject } from '../lib/types'
import { MilkyWay } from '../components/stars/MilkyWay'
import { SkyMap } from '../components/stars/SkyMap'
import { StarIcon } from '../components/stars/Star'
import './sky.css'

// The whole sky (stars-sky): every topic a star, a constellation for each subject, the Milky Way behind them. The address
// holds what is shown (?subject= brings one constellation forward, ?star= picks a star), so Tonight's lists can open the
// sky on either. Beside the map a card says what the picked star, the constellation or the whole sky needs; on a phone
// the card is a sheet over the bottom of the map.

const KEY: Stage[] = ['shining', 'cooling', 'giant', 'dying', 'nova', 'remnant', 'new']
const LIFE: Stage[] = ['shining', 'cooling', 'giant', 'dying', 'nova', 'remnant']
const HEALTH: [Stage, string][] = [
  ['shining', '#cfe0ff'], ['cooling', '#ffd88a'], ['giant', '#ff8a3d'], ['dying', '#f0402a'], ['nova', '#9fe6ff'], ['remnant', '#d79ac4'], ['new', '#3a2d52'],
]
const SHOWN_NEEDS = 5
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const sameInset = (a: Inset | null, b: Inset) => !!a && a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left

export function SkyPage({ path }: { path: string }) {
  const q = query(path)
  const subjectParam = Number(q.get('subject')) || null
  const starParam = Number(q.get('star')) || null
  const [data, setData] = useState<SkyData | null>(null)
  const [error, setError] = useState('')
  const loadedAt = useRef(0)
  const phone = useMedia('(max-width: 760px)')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [keyOpen, setKeyOpen] = useState(false)

  const load = useCallback(() => {
    api.get<SkyData>('/api/sky')
      .then(d => {
        loadedAt.current = Date.now()
        setError('')
        setData(d)
      })
      .catch(e => setError(e instanceof Error ? e.message : 'Something went wrong'))
  }, [])
  useEffect(load, [load])
  // Back on the page after a while: stars change by the day, so look again.
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - loadedAt.current > 10 * 60_000) load() }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [load])

  const subjects = data?.subjects ?? []
  const stars = data?.stars ?? []
  const now = loadedAt.current || Date.now()
  const picked = stars.find(s => s.id === starParam) ?? null
  const focus = subjects.some(s => s.id === subjectParam) ? subjectParam : null
  const focusSubject = subjects.find(s => s.id === focus)
  const constellations = new Set(stars.map(s => s.subjectId)).size

  // Chips and picks change the view, not the page: they replace the address rather than add to the history.
  const go = (subject: number | null, star: number | null) => {
    const p = new URLSearchParams()
    if (subject != null) p.set('subject', String(subject))
    if (star != null) p.set('star', String(star))
    const qs = p.toString()
    navigate(qs ? `/sky?${qs}` : '/sky', true)
  }
  const pick = (id: number) => {
    const s = stars.find(x => x.id === id)
    if (s) go(focus != null && s.subjectId !== focus ? s.subjectId : focus, id)
  }
  const choose = (subject: number | null) => go(subject, picked && (subject == null || picked.subjectId === subject) ? picked.id : null)
  // A tap on the open sky puts away the key, then the picked star.
  const close = () => {
    if (keyOpen) setKeyOpen(false)
    else if (picked) go(focus, null)
  }

  useEffect(() => { setSheetOpen(false) }, [starParam, focus])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  })

  // Where the page's own panels cover the map, so the camera frames the stars in the open sky between them.
  const pageRef = useRef<HTMLElement>(null)
  const topRef = useRef<HTMLElement>(null)
  const chipsRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLElement>(null)
  const keyRef = useRef<HTMLDivElement>(null)
  const [inset, setInset] = useState<Inset | null>(null)
  const hasStars = stars.length > 0
  useLayoutEffect(() => {
    if (!hasStars) return
    const measure = () => {
      const page = pageRef.current?.getBoundingClientRect()
      if (!page) return
      const bottomOf = (el: Element | null) => (el ? el.getBoundingClientRect().bottom - page.top : 0)
      const top = Math.max(bottomOf(topRef.current), bottomOf(chipsRef.current))
      const card = cardRef.current?.getBoundingClientRect()
      const key = keyRef.current?.getBoundingClientRect()
      const next = phone
        ? { top: Math.round(top + 6), right: 8, bottom: Math.round(card ? page.bottom - card.top + 8 : 8), left: 8 }
        : { top: Math.round(top + 12), right: Math.round(card ? page.right - card.left + 16 : 24), bottom: Math.round(key ? page.bottom - key.top + 12 : 24), left: 24 }
      setInset(prev => (sameInset(prev, next) ? prev : next))
    }
    measure()
    const watch = new ResizeObserver(measure)
    for (const el of [pageRef.current, topRef.current, chipsRef.current, cardRef.current, keyRef.current]) if (el) watch.observe(el)
    return () => watch.disconnect()
  }, [phone, hasStars, starParam, focus, sheetOpen, keyOpen])

  // The chips scroll sideways when there are more than fit: the edges with more fade, and the chosen one comes into view.
  const rowRef = useRef<HTMLDivElement>(null)
  const [fade, setFade] = useState<'left' | 'right' | 'both' | undefined>()
  const edges = useCallback(() => {
    const row = rowRef.current
    if (!row) return
    const left = row.scrollLeft > 2
    const right = row.scrollLeft + row.clientWidth < row.scrollWidth - 2
    setFade(left && right ? 'both' : left ? 'left' : right ? 'right' : undefined)
  }, [])
  useLayoutEffect(() => {
    const row = rowRef.current
    if (!row) return
    const on = row.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (on && on.offsetLeft < row.scrollLeft) row.scrollLeft = on.offsetLeft - 24
    else if (on && on.offsetLeft + on.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = on.offsetLeft + on.offsetWidth - row.clientWidth + 24
    edges()
    const watch = new ResizeObserver(edges)
    watch.observe(row)
    return () => watch.disconnect()
  }, [focus, hasStars, phone, edges])

  const chips = hasStars && (
    <div className="sky-chips" ref={chipsRef}>
      <div className="sky-chips-row" ref={rowRef} role="group" aria-label="Constellations" data-fade={fade} onScroll={edges}>
        <button type="button" aria-pressed={focus == null} onClick={() => choose(null)}>All</button>
        {subjects.map(s => (
          <button
            key={s.id}
            type="button"
            aria-pressed={focus === s.id}
            aria-label={s.name ? `${s.code} ${s.name}` : undefined}
            style={{ '--c': s.colour } as CSSProperties}
            onClick={() => choose(s.id)}
          >
            <i aria-hidden="true" />
            {s.code}
          </button>
        ))}
      </div>
    </div>
  )

  let card = null
  if (picked) card = <StarCard star={picked} subject={subjects.find(s => s.id === picked.subjectId)} now={now} onClose={close} />
  else if (focusSubject) {
    card = <ConstellationCard subject={focusSubject} stars={stars.filter(s => s.subjectId === focusSubject.id)} now={now} onPick={pick} />
  } else card = <SkyCard stars={stars} now={now} onPick={pick} />

  const zoomAt = phone && inset ? ({ '--sm-zoom-bottom': `${inset.bottom + 4}px`, '--sm-zoom-right': '12px' } as CSSProperties) : undefined

  return (
    <main className="sky" ref={pageRef} style={zoomAt}>
      <MilkyWay />

      <header className="sky-top" ref={topRef}>
        {!phone && (
          <Link className="pill-glass sky-back" to="/">
            <ChevronLeft size={18} strokeWidth={2.2} aria-hidden="true" />
            Tonight
          </Link>
        )}
        <div className="sky-title">
          <h1>Your sky</h1>
          {data && <span>{skyCountText(stars.length, constellations)}</span>}
        </div>
        {phone && hasStars && (
          <button type="button" className="pill-glass sky-key-toggle" aria-expanded={keyOpen} onClick={() => setKeyOpen(o => !o)}>Key</button>
        )}
        {phone && chips}
      </header>
      {!phone && chips}

      {/* After the page's own controls in the order Tab goes, under them on screen. */}
      {hasStars && inset && (
        <SkyMap
          stars={stars}
          subjects={subjects}
          focus={focus}
          selected={picked?.id ?? null}
          labels="all"
          camera="fit-focus"
          onPick={pick}
          onBackground={close}
          inset={inset}
          label="Your sky: every topic is a star, in a constellation for each subject"
        />
      )}

      {hasStars && (
        <aside
          ref={cardRef}
          className="sky-card"
          data-open={sheetOpen || undefined}
          data-stage={picked?.star.stage}
          aria-label={picked ? picked.name : focusSubject ? focusSubject.code : 'All constellations'}
        >
          {phone && <SheetHandle open={sheetOpen} onOpen={setSheetOpen} />}
          {card}
        </aside>
      )}

      {hasStars && (!phone || keyOpen) && (
        <div className="sky-key" ref={keyRef}>
          <ul aria-label="Key">
            {KEY.map(s => (
              <li key={s}>
                <StarIcon stage={s} size={18} />
                {stageLabel(s)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {data && !hasStars && (
        <div className="sky-empty">
          <h2>Nothing in your sky yet</h2>
          <p>Every topic is a star. Test it and it shines. Leave it and it cools, swells and goes supernova.</p>
          <Link className="pill" to="/new">Light your first star</Link>
        </div>
      )}
      {!data && error && (
        <div className="sky-empty" role="alert">
          <h2>Your sky didn't load</h2>
          <p>{error}</p>
          <button type="button" className="pill-glass" onClick={load}>Try again</button>
        </div>
      )}
    </main>
  )
}

/** The sheet's handle on a phone: a tap opens or closes it, and so does a swipe up or down. */
function SheetHandle({ open, onOpen }: { open: boolean; onOpen: (open: boolean) => void }) {
  const from = useRef<number | null>(null)
  const swiped = useRef(false)
  const down = (e: PointerEvent<HTMLButtonElement>) => {
    from.current = e.clientY
    swiped.current = false
  }
  const up = (e: PointerEvent<HTMLButtonElement>) => {
    if (from.current == null) return
    const dy = e.clientY - from.current
    from.current = null
    if (Math.abs(dy) < 20) return
    swiped.current = true
    onOpen(dy < 0)
  }
  return (
    <button
      type="button"
      className="sky-grab"
      aria-expanded={open}
      aria-label={open ? 'Show less' : 'Show more'}
      onPointerDown={down}
      onPointerUp={up}
      onClick={() => {
        if (swiped.current) swiped.current = false
        else onOpen(!open)
      }}
    >
      <span />
    </button>
  )
}

function subjectLine(subject: Subject | undefined) {
  if (!subject) return ''
  const name = subject.name ? `${subject.code} ${subject.name}` : subject.code
  return subject.gone ? `${name}, removed in Tidal` : name
}

/** A picked star: its stage, its countdown, how it went last time and the one thing to do. */
function StarCard({ star, subject, now, onClose }: { star: SkyStar; subject: Subject | undefined; now: number; onClose: () => void }) {
  const { stage, lastScore, lastTested } = star.star
  const at = LIFE.indexOf(stage)
  return (
    <div className="sky-body" data-stage={stage}>
      <div className="sky-chiprow">
        <span className="sky-stage"><i aria-hidden="true" />{stageLabel(stage)}</span>
        <button type="button" className="sky-close" aria-label="Close" onClick={onClose}><X size={18} aria-hidden="true" /></button>
      </div>
      <h2 className="sky-name" data-long={star.name.length > 28 || undefined}>{star.name}</h2>
      <p className="sky-sub sky-extra">{subjectLine(subject)}</p>
      <p className="sky-countdown">{countdownText(star.star, now)}</p>
      {at >= 0 && (
        <div className="sky-extra" aria-hidden="true">
          <div className="sky-life">{LIFE.map((s, i) => <i key={s} data-on={i === at || undefined} />)}</div>
          <div className="sky-life-ends"><span>Shining</span><span>Supernova</span></div>
        </div>
      )}
      <dl className="sky-stats sky-extra">
        <div><dt>last score</dt><dd>{lastScore ? `${lastScore.got} of ${lastScore.total}` : 'None yet'}</dd></div>
        <div><dt>last tested</dt><dd>{lastTested ? cap(agoText(lastTested, now)) : 'Never'}</dd></div>
        <div><dt>points</dt><dd>{star.pointCount}</dd></div>
        <div><dt>rounds so far</dt><dd>{star.rounds}</dd></div>
      </dl>
      <Link className="pill sky-go" to={`/sit/${star.id}`}>{verbFor(stage)}</Link>
      <Link className="sky-open sky-extra" to={`/topic/${star.id}`}>Open the topic</Link>
    </div>
  )
}

/** A constellation brought forward: its next exam, its health, the stars in it that need him and the one to do. */
function ConstellationCard({ subject, stars, now, onPick }: { subject: Subject; stars: SkyStar[]; now: number; onPick: (id: number) => void }) {
  const counts = skyCounts(stars)
  const next = nextStar(stars)
  return (
    <div className="sky-body">
      <h2 className="sky-code" style={{ color: readableColour(subject.colour) }}>{subject.code}</h2>
      {subject.name && <p className="sky-code-name">{subject.name}</p>}
      <p className="sky-exam sky-extra">{subject.gone ? 'Removed in Tidal. Its stars stay in your sky.' : examText(subject.examDate, now)}</p>
      {stars.length > 0 && <Health counts={counts} />}
      <p className="sky-counts">{stars.length ? countsText(counts) : 'No stars here yet'}</p>
      {stars.length > 0 && <NeedYou stars={needYou(stars)} now={now} onPick={onPick} calm="Nothing here needs you tonight." />}
      {stars.length === 0 && !subject.gone && <Link className="pill sky-go" to={`/new?subject=${subject.id}`}>Light the first one</Link>}
      {next && <Link className="pill sky-go" to={`/sit/${next.id}`}>{verbFor(next.star.stage, next.name)}</Link>}
    </div>
  )
}

/** Nothing picked: the whole sky's health, what needs him across it and the one to do. */
function SkyCard({ stars, now, onPick }: { stars: SkyStar[]; now: number; onPick: (id: number) => void }) {
  const counts = skyCounts(stars)
  const next = nextStar(stars)
  return (
    <div className="sky-body">
      <h2 className="sky-all">All constellations</h2>
      <Health counts={counts} />
      <p className="sky-counts">{countsText(counts)}</p>
      <NeedYou stars={needYou(stars)} now={now} onPick={onPick} calm="Nothing needs you tonight." />
      {next && <Link className="pill sky-go" to={`/sit/${next.id}`}>{verbFor(next.star.stage, next.name)}</Link>}
    </div>
  )
}

function Health({ counts }: { counts: SkyCounts }) {
  return (
    <div className="sky-health sky-extra" aria-hidden="true">
      {HEALTH.filter(([stage]) => counts.byStage[stage] > 0).map(([stage, colour]) => (
        <i key={stage} style={{ flex: counts.byStage[stage], background: colour }} />
      ))}
    </div>
  )
}

function NeedYou({ stars, now, onPick, calm }: { stars: SkyStar[]; now: number; onPick: (id: number) => void; calm: string }) {
  if (!stars.length) return <p className="sky-calm sky-extra">{calm}</p>
  return (
    <div className="sky-need sky-extra">
      <h3>{stars.length === 1 ? '1 star needs you' : `${stars.length} stars need you`}</h3>
      <ul>
        {stars.slice(0, SHOWN_NEEDS).map(s => (
          <li key={s.id}>
            <button type="button" className="sky-row" data-stage={s.star.stage} onClick={() => onPick(s.id)}>
              <StarIcon stage={s.star.stage} size={26} />
              <span>
                <b>{s.name}</b>
                <small>{cap(countdownText(s.star, now, { short: true }))}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {stars.length > SHOWN_NEEDS && <p className="sky-calm">{stars.length - SHOWN_NEEDS} more on the map</p>}
    </div>
  )
}
