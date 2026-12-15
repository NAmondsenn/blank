import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, Ref } from 'react'
import { api } from '../lib/api'
import { Link, navigate } from '../lib/router'
import { useMedia, useScrollFade, useSize } from '../lib/hooks'
import { needYou, nextStar, readableColour, skyCounts, verbFor } from '../lib/sky'
import { brightFigure, chipText, examFigure, healedFigure, leftText, needLine, urgentSubject, weekFigure } from '../lib/tonight'
import type { HomeData, SkyStar, Subject } from '../lib/types'
import { Constellations } from '../components/stars/Constellations'
import { Figure } from '../components/stars/Figure'
import { MilkyWay } from '../components/stars/MilkyWay'
import { NovaMoment } from '../components/stars/NovaMoment'
import { Health, StarRow } from '../components/stars/SkyCard'
import { SkyMap } from '../components/stars/SkyMap'
import './tonight.css'

// Tonight, the home page: stars-home on a wide screen, stars-phone on a phone. The sky in a window (the dying stars and
// supernovas named), the stars that need him and the one to do, the four figures (his note 4) and the constellations.
// Every star, constellation and figure here opens the sky shadowed down to what was tapped (notes 3 and 5). A star he
// hasn't seen go supernova takes the whole screen first. With nothing yet, each part says what to do.

const LINE = 'Every topic is a star. Test it and it shines. Leave it and it cools, swells and goes supernova.'
/** How many of the stars that need him are named; the rest are a link away. */
const NAMED = 3
/** How many stars each constellation lists here; the topics page lists every one. */
const PER_CONSTELLATION = 5

const inSky = (s: SkyStar) => `/sky?subject=${s.subjectId}&star=${s.id}`

export function TonightPage() {
  const [data, setData] = useState<HomeData | null>(null)
  const [error, setError] = useState('')
  const loadedAt = useRef(0)
  const phone = useMedia('(max-width: 760px)')
  const [nova, setNova] = useState<number | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const backToPage = useRef(false)

  const load = useCallback(() => {
    api.get<HomeData>('/api/home')
      .then(d => {
        loadedAt.current = Date.now()
        setError('')
        setData(d)
        // The newest supernova he hasn't been shown, once, on load.
        setNova(open => open ?? d.novaUnseen[0] ?? null)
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

  // The moment's two answers both mark the star seen. "Reignite it" goes on to the sitting (its link does); "Not now"
  // closes it and puts focus back on the page, at its heading.
  const seen = (id: number) => { api.post(`/api/topics/${id}/nova-seen`).catch(() => undefined) }
  const later = (id: number) => {
    seen(id)
    backToPage.current = true
    setNova(null)
  }
  useEffect(() => {
    if (nova != null || !backToPage.current) return
    backToPage.current = false
    headingRef.current?.focus({ preventScroll: true })
  }, [nova])

  const stars = data?.stars ?? []
  const now = loadedAt.current || Date.now()
  const novaStar = stars.find(s => s.id === nova)
  const pick = (id: number) => {
    const s = stars.find(x => x.id === id)
    if (s) navigate(inSky(s))
  }

  const page = phone
    ? <PhoneTonight data={data} error={error} onRetry={load} now={now} onPick={pick} headingRef={headingRef} />
    : <WideTonight data={data} error={error} onRetry={load} now={now} onPick={pick} headingRef={headingRef} />

  return (
    <main className="tn">
      <div className="tn-night" aria-hidden="true"><MilkyWay /></div>
      {page}
      {novaStar && <NovaMoment star={novaStar} now={now} onReignite={() => seen(novaStar.id)} onLater={() => later(novaStar.id)} />}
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
}

/** stars-home: the words and the stars that need him on the left, the sky's window on the right, then the figures and
 * the constellations. Between a phone and a wide screen the window goes under the words. */
function WideTonight({ data, error, onRetry, now, onPick, headingRef }: PageProps) {
  const stars = data?.stars ?? []
  const subjects = data?.subjects ?? []
  const next = nextStar(stars)
  return (
    <>
      <section className="tn-hero" aria-labelledby="tn-title">
        <div className="tn-lead">
          <p className="tn-date">{data?.today ?? '\u00a0'}</p>
          <h1 id="tn-title" ref={headingRef} tabIndex={-1}>Your sky tonight</h1>
          <p className="tn-line">{LINE}</p>
          {stars.length > 0 && <NeedList stars={stars} subjects={subjects} now={now} phone={false} />}
          {next && <Link className="pill tn-go" to={`/sit/${next.id}`}>{verbFor(next.star.stage, next.name)}</Link>}
          {!data && error && <LoadError error={error} onRetry={onRetry} />}
        </div>
        <div className="tn-sky">
          <div className="tn-window">
            {stars.length > 0 && (
              <SkyMap stars={stars} subjects={subjects} labels="urgent" camera="fixed" onPick={onPick} label="Tonight's sky: your topics as stars" />
            )}
            {data && !stars.length && <EmptySky />}
          </div>
          {stars.length > 0 && (
            <Link className="pill-glass tn-expand" to="/sky"><ExpandIcon />Expand the sky</Link>
          )}
        </div>
      </section>
      {data && <Figures data={data} now={now} />}
      {data && <ConstellationList subjects={subjects} stars={stars} />}
    </>
  )
}

/** stars-phone: the most urgent constellation framed at the top, the constellations as chips along its lower edge
 * (note 5), then on a sheet the stars that need him, the figures two by two and the constellations. */
function PhoneTonight({ data, error, onRetry, now, onPick, headingRef }: PageProps) {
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
        {data && !stars.length && <EmptySky line />}
      </div>
      <div className="tn-sheet">
        {stars.length > 0 && <NeedList stars={stars} subjects={subjects} now={now} phone />}
        {next && <Link className="pill tn-go" to={`/sit/${next.id}`}>{verbFor(next.star.stage, next.name)}</Link>}
        {!data && error && <LoadError error={error} onRetry={onRetry} />}
        {data && <Figures data={data} now={now} />}
        {data && <ConstellationList subjects={subjects} stars={stars} />}
      </div>
    </>
  )
}

/** A phone's hero: the constellation of the star to do next, framed, its stars buttons that open the sky on them; the
 * chips lie over its lower edge and it frames its stars above them. It waits for their height, so it frames once, in
 * place, rather than easing up after. */
function PhoneHero({ stars, subjects, onPick }: { stars: SkyStar[]; subjects: Subject[]; onPick: (id: number) => void }) {
  const front = urgentSubject(stars)
  const code = subjects.find(s => s.id === front)?.code
  const chipsRef = useRef<HTMLElement>(null)
  const chips = useSize(chipsRef)
  return (
    <>
      {chips && (
        <SkyMap
          stars={stars}
          subjects={subjects}
          focus={front}
          labels="focus"
          camera="fit-focus"
          still
          inset={{ top: 0, right: 0, bottom: Math.ceil(chips.h) + 4, left: 0 }}
          onPick={onPick}
          label={code ? `Your ${code} constellation` : 'Your sky'}
        />
      )}
      <Chips subjects={subjects} stars={stars} navRef={chipsRef} />
    </>
  )
}

/** The stars that need him, most urgent first, the first few by name; each opens the sky on that star. */
function NeedList({ stars, subjects, now, phone }: { stars: SkyStar[]; subjects: Subject[]; now: number; phone: boolean }) {
  const needs = needYou(stars)
  if (!needs.length) return <p className="tn-calm">Nothing needs you tonight.</p>
  const code = (s: SkyStar) => subjects.find(x => x.id === s.subjectId)?.code ?? ''
  return (
    <section className="tn-need" aria-labelledby="tn-need-title">
      <h2 id="tn-need-title">{needs.length === 1 ? '1 star needs you' : `${needs.length} stars need you`}</h2>
      <ul>
        {needs.slice(0, NAMED).map((s, i) => (
          <li key={s.id}>
            <StarRow
              star={s}
              to={inSky(s)}
              size={28}
              line={phone ? code(s) : needLine(code(s), s.star, now, i === 0)}
              aside={phone && s.star.stage === 'nova' ? 'Supernova' : leftText(s.star)}
            />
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
        <Figure figure={brightFigure(data.bright, dying)} to={data.stars.length ? '/sky' : undefined} />
        <Figure figure={weekFigure(data.week, now)} />
        <Figure figure={healedFigure(data.healed, now)} />
      </div>
    </section>
  )
}

/** The constellations as columns; with no subjects in Tidal yet, where they come from. */
function ConstellationList({ subjects, stars }: { subjects: Subject[]; stars: SkyStar[] }) {
  return (
    <section className="tn-cons" aria-labelledby="tn-cons-title">
      <h2 id="tn-cons-title" className="sr-only">Constellations</h2>
      {subjects.length > 0 ? (
        <Constellations subjects={subjects} stars={stars} limit={PER_CONSTELLATION} />
      ) : (
        <div className="tn-nosubjects">
          <h3>No constellations yet</h3>
          <p>Each of your subjects in Tidal is a constellation. Add them in Tidal and they show here.</p>
        </div>
      )}
    </section>
  )
}

/** The constellations as chips on a phone's hero: each opens the sky toggled to it, the others shadowed (note 5). */
function Chips({ subjects, stars, navRef }: { subjects: Subject[]; stars: SkyStar[]; navRef: Ref<HTMLElement> }) {
  const rowRef = useRef<HTMLUListElement>(null)
  const fade = useScrollFade(rowRef)
  return (
    <nav className="tn-chips" ref={navRef} aria-label="Constellations">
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

/** An empty sky, as an invitation. */
function EmptySky({ line = false }: { line?: boolean }) {
  return (
    <div className="tn-empty">
      <h2>Nothing in your sky yet</h2>
      {line && <p>{LINE}</p>}
      <Link className="pill" to="/new">Light your first star</Link>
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
