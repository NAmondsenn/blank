import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { ChevronLeft } from 'lucide-react'
import { api, errorText } from '../lib/api'
import { Link, navigate, query } from '../lib/router'
import { useMedia } from '../lib/hooks'
import { LIFE_ORDER, SKY_INTRO, skyCountText, stageLabel, stageMeans, stageToDo, viewAnnouncement } from '../lib/sky'
import type { Inset } from '../lib/sky'
import type { SkyData } from '../lib/types'
import { NightSky } from '../components/stars/NightSky'
import { SkyMap } from '../components/stars/SkyMap'
import { ConstellationCard, SkyCard, StarCard } from '../components/stars/SkyCard'
import { StarIcon } from '../components/stars/Star'
import './sky.css'

// The whole sky (stars-sky): every topic a star, a constellation for each subject, the deep night behind them. The address
// holds what is shown (?subject= brings one constellation forward, ?star= picks a star), so Tonight's lists can open the
// sky on either. Bringing a constellation forward quietens the others to half strength where they are: from 1100 px wide the camera stays; narrower, it frames the constellation but stays far enough out for its
// neighbours to show. Beside the map a card says what the picked star, the constellation or the whole sky needs; on a
// phone the card is a sheet over the bottom of the map.

/** Below 1100 px, how much closer than the whole sky the camera may go to frame a constellation. */
const FOCUS_ZOOM = 1.5
// The sky comes no further out than this when it opens, so its stars keep their room on screen; a bigger sky opens on
// the constellation of the star to do next and the rest is a drag away. All, pressed, shows the whole of it.
const MIN_FIT = 0.7
const sameInset = (a: Inset | null, b: Inset) => !!a && a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left

type FocusAfter = { to: 'card' } | { to: 'star'; id: number } | null

export function SkyPage({ path }: { path: string }) {
  const q = query(path)
  const subjectParam = Number(q.get('subject')) || null
  const starParam = Number(q.get('star')) || null
  const [data, setData] = useState<SkyData | null>(null)
  const [error, setError] = useState('')
  const loadedAt = useRef(0)
  const phone = useMedia('(max-width: 760px)')
  const wide = useMedia('(min-width: 1100px)')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [keyOpen, setKeyOpen] = useState(false)
  // How often All has been pressed since a constellation was last chosen: then the map shows the whole sky, however small
  // its stars are, and each press frames it again.
  const [whole, setWhole] = useState(0)
  const pageRef = useRef<HTMLElement>(null)
  const topRef = useRef<HTMLElement>(null)
  const chipsRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLElement>(null)
  const keyRef = useRef<HTMLDivElement>(null)

  const load = useCallback(() => {
    api.get<SkyData>('/api/sky')
      .then(d => {
        loadedAt.current = Date.now()
        setError('')
        setData(d)
      })
      .catch(e => setError(errorText(e)))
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

  // Chips and picks change the view, not the page: they replace the address rather than add to the history. Keyboard
  // focus follows: a pick from the card's rows goes to the new card's heading, a close goes back to the star.
  const focusAfter = useRef<FocusAfter>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const go = (subject: number | null, star: number | null) => {
    const p = new URLSearchParams()
    if (subject != null) p.set('subject', String(subject))
    if (star != null) p.set('star', String(star))
    const qs = p.toString()
    navigate(qs ? `/sky?${qs}` : '/sky', true)
  }
  const pick = (id: number, from: 'map' | 'card' = 'map') => {
    const s = stars.find(x => x.id === id)
    if (!s) return
    if (from === 'card') focusAfter.current = { to: 'card' }
    go(focus != null && s.subjectId !== focus ? s.subjectId : focus, id)
  }
  const pickFromCard = (id: number) => pick(id, 'card')
  const choose = (subject: number | null) => go(subject, picked && (subject == null || picked.subjectId === subject) ? picked.id : null)
  // Close (the card's button, Escape) lets the star go and puts focus back on it; a tap on the open sky puts away the
  // key, then the star.
  const close = (returnFocus: boolean) => {
    if (keyOpen) setKeyOpen(false)
    else if (picked) {
      if (returnFocus) focusAfter.current = { to: 'star', id: picked.id }
      go(focus, null)
    }
  }
  useEffect(() => {
    const next = focusAfter.current
    if (!next) return
    focusAfter.current = null
    // Focus never scrolls the map or the page; the card shows its top, where the heading is.
    if (next.to === 'card') {
      if (cardRef.current) cardRef.current.scrollTop = 0
      headingRef.current?.focus({ preventScroll: true })
    } else pageRef.current?.querySelector<HTMLElement>(`.sm-star[data-id="${next.id}"]`)?.focus({ preventScroll: true })
  }, [starParam, focus])

  useEffect(() => { setSheetOpen(false) }, [starParam, focus])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close(true) }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  })

  // Where the page's own panels cover the map, so the camera frames the stars in the open sky between them.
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
        <button type="button" aria-pressed={focus == null} onClick={() => { setWhole(n => n + 1); choose(null) }}>All</button>
        {subjects.map(s => (
          <button
            key={s.id}
            type="button"
            aria-pressed={focus === s.id}
            aria-label={s.name ? `${s.code} ${s.name}` : undefined}
            style={{ '--c': s.colour } as CSSProperties}
            onClick={() => { setWhole(0); choose(s.id) }}
          >
            <i aria-hidden="true" />
            {s.code}
          </button>
        ))}
      </div>
    </div>
  )

  let card = null
  if (picked) {
    card = <StarCard star={picked} subject={subjects.find(s => s.id === picked.subjectId)} now={now} onClose={() => close(true)} headingRef={headingRef} />
  } else if (focusSubject) {
    card = (
      <ConstellationCard subject={focusSubject} stars={stars.filter(s => s.subjectId === focusSubject.id)} now={now} onPick={pickFromCard} headingRef={headingRef} />
    )
  } else card = <SkyCard stars={stars} subjects={subjects} now={now} onPick={pickFromCard} headingRef={headingRef} />

  // What a screen reader hears when the view changes (the map's buttons and the card say the rest).
  const announce = data ? viewAnnouncement(picked, focusSubject ?? null, stars, now) : ''

  const zoomAt = phone && inset ? ({ '--sm-zoom-bottom': `${inset.bottom + 4}px`, '--sm-zoom-right': '12px' } as CSSProperties) : undefined

  return (
    <main className="sky" ref={pageRef} style={zoomAt}>
      <NightSky />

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
          camera={wide ? 'fit-all' : 'fit-focus'}
          focusZoom={FOCUS_ZOOM}
          minFit={whole ? undefined : MIN_FIT}
          fitAgain={whole}
          onPick={pick}
          onBackground={() => close(false)}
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
      <p className="sr-only" role="status">{announce}</p>

      {hasStars && (!phone || keyOpen) && (
        // What each star means in plain words, and what to do about it (the names alone said
        // nothing), in a star's life order.
        <div className="sky-key" ref={keyRef}>
          <ul aria-label="Key: what each star means">
            {LIFE_ORDER.map(s => (
              <li key={s} data-stage={s}>
                <StarIcon stage={s} size={18} />
                <span className="sky-key-name">{stageLabel(s)}</span>
                <span className="sky-key-means">{stageMeans(s)}</span>
                <span className="sky-key-do">{stageToDo(s)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data && !hasStars && (
        <div className="sky-empty">
          <h2>Nothing in your sky yet</h2>
          <p>{SKY_INTRO}</p>
          <Link className="pill" to="/new">Add your first topic</Link>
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
  return (
    <button
      type="button"
      className="sky-grab"
      aria-expanded={open}
      aria-label={open ? 'Show less' : 'Show more'}
      onPointerDown={e => {
        from.current = e.clientY
        swiped.current = false
      }}
      onPointerUp={e => {
        if (from.current == null) return
        const dy = e.clientY - from.current
        from.current = null
        if (Math.abs(dy) < 20) return
        swiped.current = true
        onOpen(dy < 0)
      }}
      onClick={() => {
        if (swiped.current) swiped.current = false
        else onOpen(!open)
      }}
    >
      <span />
    </button>
  )
}
