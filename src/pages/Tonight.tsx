import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, Ref } from 'react'
import { api, errorCount, errorText } from '../lib/api'
import { Link, navigate } from '../lib/router'
import { useMedia, useScrollFade, useSize } from '../lib/hooks'
import { NO_SUBJECTS, SKY_INTRO, needYou, needYouText, nextStar, readableColour, skyCounts, verbFor } from '../lib/sky'
import { brightFigure, chipText, examFigure, healedFigure, leftText, momentStar, needLine, urgentSubject, waitingSentText, waitingText, weekFigure } from '../lib/tonight'
import type { HomeData, SkyStar, Subject } from '../lib/types'
import { Figure } from '../components/stars/Figure'
import { NightSky } from '../components/stars/NightSky'
import { NovaMoment } from '../components/stars/NovaMoment'
import { Health, StarRow } from '../components/stars/SkyCard'
import { SkyMap } from '../components/stars/SkyMap'
import './tonight.css'

// Tonight, the home page: stars-home on a wide screen, stars-phone on a phone. The sky in a window (the dying stars and
// supernovas named), the stars that need him and the one to do (or a sitting left open to carry on, ruling R23), and the
// four figures (his note 4), each with room round it. The topics by constellation are on the topics page and the sky,
// not here (his look, 17 December: the page felt cramped, too much at once).
// Every star, constellation and figure here opens the sky shadowed down to what was tapped (notes 3 and 5). A star he
// hasn't seen go supernova takes the whole screen first. With nothing yet, each part says what to do; with no subject
// in Tidal yet, the way on is Tidal (a topic needs a subject, ruling R17).

/** How many of the stars that need him are named; the rest are a link away. */
const NAMED = 3
/** The window's labels, as large as stars-home draws them. */
const WINDOW_LABELS = 1.3
/** Side by side (from 1100 px), the words overlap the window's left edge by 24 px (stars-home): the window frames its
 * sky clear of them, with a little room. */
const UNDER_WORDS = { top: 0, right: 0, bottom: 0, left: 32 }
const NO_INSET = { top: 0, right: 0, bottom: 0, left: 0 }

const inSky = (s: SkyStar) => `/sky?subject=${s.subjectId}&star=${s.id}`

type Loaded = { home: HomeData; at: number }

export function TonightPage({ tidalUrl }: { tidalUrl: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState('')
  const lastLoad = useRef(0)
  const phone = useMedia('(max-width: 760px)')
  const [nova, setNova] = useState<number | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const backToPage = useRef(false)

  const load = useCallback(() => {
    api.get<HomeData>('/api/home')
      .then(home => {
        lastLoad.current = Date.now()
        setError('')
        setLoaded({ home, at: lastLoad.current })
        // The newest supernova he hasn't been shown, once, on load; never a star reignited since.
        setNova(open => momentStar(open, home))
      })
      .catch(e => setError(errorText(e)))
  }, [])
  useEffect(load, [load])
  // Back on the page after a while: stars change by the day, so look again.
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - lastLoad.current > 10 * 60_000) load() }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [load])

  // The moment marks its star seen once, and when it closes focus goes back to the page, at its heading. "Reignite it"
  // goes on to the sitting (its link does).
  const seen = (id: number) => { api.post(`/api/topics/${id}/nova-seen`).catch(() => undefined) }
  const closeMoment = () => {
    backToPage.current = true
    setNova(null)
  }
  useEffect(() => {
    if (nova != null || !backToPage.current) return
    backToPage.current = false
    headingRef.current?.focus({ preventScroll: true })
  }, [nova])

  const data = loaded?.home ?? null
  const now = loaded?.at ?? 0
  const novaStar = data?.stars.find(s => s.id === nova)
  const pick = (id: number) => {
    const s = data?.stars.find(x => x.id === id)
    if (s) navigate(inSky(s))
  }

  const props = { data, error, onRetry: load, now, onPick: pick, headingRef, tidalUrl }
  return (
    <main className="tn">
      <div className="tn-night" aria-hidden="true"><NightSky /></div>
      {phone ? <PhoneTonight {...props} /> : <WideTonight {...props} />}
      {novaStar && <NovaMoment star={novaStar} now={now} onSeen={() => seen(novaStar.id)} onClose={closeMoment} />}
    </main>
  )
}

type PageProps = {
  data: HomeData | null
  error: string
  onRetry: () => void
  now: number
  onPick: (id: number) => void
  headingRef: Ref<HTMLHeadingElement>
  tidalUrl: string
}

/** stars-home: the words and the stars that need him on the left, the sky's window on the right, then the figures.
 * Below a wide screen the window goes under the words. */
function WideTonight({ data, error, onRetry, now, onPick, headingRef, tidalUrl }: PageProps) {
  const stars = data?.stars ?? []
  const subjects = data?.subjects ?? []
  const next = nextStar(stars)
  const sideBySide = useMedia('(min-width: 1100px)')
  return (
    <>
      <section className="tn-hero" aria-labelledby="tn-title">
        <div className="tn-lead">
          <p className="tn-date">{data?.today ?? '\u00a0'}</p>
          <h1 id="tn-title" ref={headingRef} tabIndex={-1}>Your sky tonight</h1>
          <p className="tn-line">{SKY_INTRO}</p>
          {stars.length > 0 && <NeedList stars={stars} subjects={subjects} now={now} phone={false} />}
          <GoOn data={data} next={next} />
          {data && <WaitingCards count={data.cardsWaiting} onSent={onRetry} />}
          {!data && error && <LoadError error={error} onRetry={onRetry} />}
        </div>
        <div className="tn-sky">
          <div className="tn-window">
            {stars.length > 0 && (
              <SkyMap
                stars={stars}
                subjects={subjects}
                labels="urgent"
                camera="fixed"
                labelScale={WINDOW_LABELS}
                tags="code"
                inset={sideBySide ? UNDER_WORDS : NO_INSET}
                onPick={onPick}
                label="Tonight's sky: your topics as stars"
              />
            )}
            {data && !stars.length && <EmptySky hasSubjects={subjects.length > 0} tidalUrl={tidalUrl} />}
          </div>
          {stars.length > 0 && (
            <Link className="pill-glass tn-expand" to="/sky"><ExpandIcon />Expand the sky</Link>
          )}
        </div>
      </section>
      {data && <Figures data={data} now={now} />}
    </>
  )
}

/** stars-phone: the most urgent constellation framed at the top, the constellations as chips along its lower edge
 * (note 5), then on a sheet the stars that need him and the figures two by two. */
function PhoneTonight({ data, error, onRetry, now, onPick, headingRef, tidalUrl }: PageProps) {
  const stars = data?.stars ?? []
  const subjects = data?.subjects ?? []
  const next = nextStar(stars)
  return (
    <>
      <header className="tn-head">
        <div>
          <p className="tn-date">{data?.today ?? '\u00a0'}</p>
          <h1 ref={headingRef} tabIndex={-1}>Your sky tonight</h1>
        </div>
        {stars.length > 0 && <Link className="tn-round" to="/sky" aria-label="Expand the sky"><ExpandIcon /></Link>}
      </header>
      <div className="tn-view">
        {stars.length > 0 && <PhoneHero stars={stars} subjects={subjects} onPick={onPick} />}
        {data && !stars.length && <EmptySky hasSubjects={subjects.length > 0} tidalUrl={tidalUrl} line />}
      </div>
      <div className="tn-sheet">
        {stars.length > 0 && <NeedList stars={stars} subjects={subjects} now={now} phone />}
        <GoOn data={data} next={next} />
        {data && <WaitingCards count={data.cardsWaiting} onSent={onRetry} />}
        {!data && error && <LoadError error={error} onRetry={onRetry} />}
        {data && <Figures data={data} now={now} />}
      </div>
    </>
  )
}

/** A phone's hero: the constellation of the star to do next, framed, its stars buttons that open the sky on them. Its
 * code is written top left as stars-phone draws it (the map names nothing itself), and the chips lie over its lower
 * edge; the map frames its stars between the two. It waits for their sizes, so it frames once, in place. */
function PhoneHero({ stars, subjects, onPick }: { stars: SkyStar[]; subjects: Subject[]; onPick: (id: number) => void }) {
  const front = urgentSubject(stars)
  const subject = subjects.find(s => s.id === front)
  const captionRef = useRef<HTMLParagraphElement>(null)
  const chipsRef = useRef<HTMLElement>(null)
  const caption = useSize(captionRef)
  const chips = useSize(chipsRef)
  const ready = chips && (caption || !subject)
  return (
    <>
      {subject && (
        <p className="tn-caption" ref={captionRef} aria-hidden="true" style={{ color: readableColour(subject.colour) }}>{subject.code}</p>
      )}
      {ready && (
        <SkyMap
          stars={stars}
          subjects={subjects}
          focus={front}
          labels="focus"
          camera="fit-focus"
          still
          tags="none"
          inset={{ top: caption ? Math.ceil(caption.h) : 0, right: 0, bottom: Math.ceil(chips.h) + 4, left: 0 }}
          onPick={onPick}
          label={subject ? `Your ${subject.code} constellation` : 'Your sky'}
        />
      )}
      <Chips subjects={subjects} stars={stars} current={front} navRef={chipsRef} />
    </>
  )
}

/** The one thing to do: carry on a sitting left open (ruling R23), else the star to do next. */
function GoOn({ data, next }: { data: HomeData | null; next: SkyStar | null }) {
  if (data?.open) return <Link className="pill tn-go" to={`/sit/${data.open.topicId}`}>Carry on {data.open.name}</Link>
  return next ? <Link className="pill tn-go" to={`/sit/${next.id}`}>{verbFor(next.star.stage, next.name)}</Link> : null
}

/** Cards made in Blank before cards went through Tidal (fix round M6), still kept here: how many, and a button that
 * sends them to GetFlashed. Each leaves Blank only once it is there, so a send that stops part-way loses none. What a
 * send said stays after the page reloads its figures (when none are left the count goes, the line stays). */
function WaitingCards({ count, onSent }: { count: number; onSent: () => void }) {
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ text: string; failed?: boolean } | null>(null)
  if (!count && !said) return null
  const send = async () => {
    setBusy(true)
    setSaid(null)
    try {
      const r = await api.post<{ sent: number; left: number }>('/api/cards/waiting')
      setSaid({ text: waitingSentText(r.sent, r.left) })
    } catch (e) {
      const sent = errorCount(e, 'sent')
      setSaid({ text: sent ? `${errorText(e)} The rest are still waiting.` : errorText(e), failed: true })
    } finally {
      setBusy(false)
      onSent()
    }
  }
  return (
    <section className="tn-waiting" aria-label="Cards waiting for GetFlashed">
      {count > 0 && <p>{waitingText(count)}</p>}
      {said && <p key={said.text} className={said.failed ? 'tn-waiting-error' : 'tn-waiting-said'} role={said.failed ? 'alert' : 'status'}>{said.text}</p>}
      {count > 0 && <button type="button" className="pill-glass" disabled={busy} onClick={() => void send()}>{busy ? 'Sending…' : 'Send them'}</button>}
    </section>
  )
}

/** The stars that need him, most urgent first, the first few by name; each opens the sky on that star. */
function NeedList({ stars, subjects, now, phone }: { stars: SkyStar[]; subjects: Subject[]; now: number; phone: boolean }) {
  const needs = needYou(stars)
  if (!needs.length) return <p className="tn-calm">Nothing needs you tonight.</p>
  const code = (s: SkyStar) => subjects.find(x => x.id === s.subjectId)?.code ?? ''
  // How long each has left, always on one line and to the right ("2 days left", "Gone"), so the column reads evenly
  // (his look, 17 December: "2 days" over "left" beside a one-line "Gone" looked uneven).
  const left = (s: SkyStar) => (phone && s.star.stage === 'nova' ? 'Supernova' : leftText(s.star))
  return (
    <section className="tn-need" aria-labelledby="tn-need-title">
      <h2 id="tn-need-title">{needYouText(needs.length)}</h2>
      <ul>
        {needs.slice(0, NAMED).map((s, i) => (
          <li key={s.id}>
            <StarRow star={s} to={inSky(s)} size={28} line={phone ? code(s) : needLine(code(s), s.star, now, i === 0)} aside={left(s)} />
          </li>
        ))}
      </ul>
      {/* On a phone the chips say how many need him in each constellation. */}
      {needs.length > NAMED && !phone && <Link className="tn-more" to="/sky">{needs.length - NAMED} more in your sky</Link>}
    </section>
  )
}

/** The four figures, his note 4. Next exam opens the sky on its subject, Still bright the whole sky. */
function Figures({ data, now }: { data: HomeData; now: number }) {
  const exam = data.nextExam
  const subject = exam?.subjectId != null ? data.subjects.find(s => s.id === exam.subjectId) : undefined
  const dying = skyCounts(data.stars).byStage.dying
  return (
    <section className="tn-figures" aria-labelledby="tn-figures-title">
      <h2 id="tn-figures-title" className="sr-only">Your sky in numbers</h2>
      <div className="figs">
        <Figure figure={examFigure(exam)} to={subject && `/sky?subject=${subject.id}`} colour={subject && readableColour(subject.colour)} />
        <Figure figure={brightFigure(data.bright, dying, data.subjects.length > 0)} to={data.stars.length ? '/sky' : undefined} />
        <Figure figure={weekFigure(data.week, now)} />
        <Figure figure={healedFigure(data.healed, now)} />
      </div>
    </section>
  )
}

/** The constellations as chips on a phone's hero: each opens the sky toggled to it, the others shadowed (note 5). The
 * hero's own constellation is marked current, and brought into view when the row scrolls. */
function Chips({ subjects, stars, current, navRef }: { subjects: Subject[]; stars: SkyStar[]; current: number | null; navRef: Ref<HTMLElement> }) {
  const rowRef = useRef<HTMLUListElement>(null)
  const fade = useScrollFade(rowRef)
  useLayoutEffect(() => {
    const row = rowRef.current
    const on = row?.querySelector<HTMLElement>('[aria-current]')?.parentElement
    if (!row || !on || on.offsetLeft + on.offsetWidth <= row.clientWidth) return
    // To where the row snaps with that chip first, as a swipe would leave it (scroll-padding-inline in tonight.css).
    row.scrollLeft = Math.min(on.offsetLeft - 16, row.scrollWidth - row.clientWidth)
  }, [current])
  return (
    <nav className="tn-chips" ref={navRef} aria-label="Constellations in the sky">
      <ul ref={rowRef} data-fade={fade}>
        {subjects.map(s => {
          const own = stars.filter(x => x.subjectId === s.id)
          const says = chipText(own)
          return (
            <li key={s.id}>
              <Link
                className="tn-chip"
                to={`/sky?subject=${s.id}`}
                style={{ '--c': s.colour } as CSSProperties}
                aria-current={s.id === current ? 'true' : undefined}
                aria-label={`${s.name ? `${s.code} ${s.name}` : s.code}, ${says}`}
              >
                <b style={{ color: readableColour(s.colour) }}>{s.code}</b>
                <Health counts={skyCounts(own)} />
                <small>{says}</small>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** An empty sky, as an invitation: light the first star, or, with no subject to put one in yet, add one in Tidal. */
function EmptySky({ hasSubjects, tidalUrl, line = false }: { hasSubjects: boolean; tidalUrl: string; line?: boolean }) {
  return (
    <div className="tn-empty">
      <h2>Nothing in your sky yet</h2>
      {hasSubjects ? (
        <>
          {line && <p>{SKY_INTRO}</p>}
          <Link className="pill" to="/new">Add your first topic</Link>
        </>
      ) : (
        <>
          <p>{NO_SUBJECTS}</p>
          {tidalUrl && <a className="pill" href={tidalUrl}>Open Tidal</a>}
        </>
      )}
    </div>
  )
}

function LoadError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="tn-error" role="alert">
      <h2>Tonight didn't load</h2>
      <p>{error}</p>
      <button type="button" className="pill-glass" onClick={onRetry}>Try again</button>
    </div>
  )
}

/** The two arrows of stars-home's "Expand the sky". */
function ExpandIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false">
      <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />
    </svg>
  )
}
