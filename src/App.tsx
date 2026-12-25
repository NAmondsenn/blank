import { Component, useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { SIGNED_OUT, api, errorText } from './lib/api'
import { isSample } from './lib/front'
import { useKeyboardWatch } from './lib/hooks'
import { takeLink } from './lib/notes'
import { pressGuard } from './lib/press'
import { Link, match, navigate, usePath } from './lib/router'
import type { Me } from './lib/types'
import { AccountMenu } from './components/stars/AccountMenu'
import { BlankMark } from './components/stars/Brand'
import { SkyDefs } from './components/stars/SkyDefs'
import { NewTopic } from './pages/NewTopic'
import { TopicPage } from './pages/Topic'
import { SittingPage } from './pages/Sitting'
import { LookBackPage } from './pages/LookBack'
import { FrontPage } from './pages/SignIn'
import { SkyPage } from './pages/Sky'
import { TonightPage } from './pages/Tonight'
import { TopicsPage } from './pages/Topics'
import './styles/shell.css'

// The app around the pages: who is signed in, the routes, the header on wider screens (stars-home) with the account menu,
// and the tab bar on a phone (stars-phone). Anyone not signed in to an approved account sees the front page (a visitor,
// or an account waiting for approval). The star drawings' shared defs are mounted once, here, for every page.

type Section = 'tonight' | 'sky' | 'topics' | 'new'

const SECTIONS: { id: Section; to: string; label: string; tab: string }[] = [
  { id: 'tonight', to: '/', label: 'Tonight', tab: 'Tonight' },
  { id: 'sky', to: '/sky', label: 'Sky', tab: 'Sky' },
  { id: 'topics', to: '/topics', label: 'Topics', tab: 'Topics' },
  { id: 'new', to: '/new', label: 'New topic', tab: 'New' },
]

function sectionOf(path: string): Section | null {
  if (match(path, '/')) return 'tonight'
  if (match(path, '/sky')) return 'sky'
  if (match(path, '/topics') || match(path, '/topic/:id') || match(path, '/sitting/:id')) return 'topics'
  if (match(path, '/new')) return 'new'
  return null
}

export function App() {
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState('')
  const path = usePath()
  useKeyboardWatch()

  const load = useCallback(() => {
    setError('')
    api.get<Me>('/api/me').then(setMe).catch(e => setError(errorText(e)))
  }, [])
  useEffect(load, [load])
  // Signed out meanwhile (in Tidal, or a sample whose day is over): the front page takes over, except from a sitting, which
  // keeps what is written on screen and offers to sign in again itself.
  useEffect(() => {
    const on = () => { if (!match(location.pathname, '/sit/:topic')) load() }
    window.addEventListener(SIGNED_OUT, on)
    return () => window.removeEventListener(SIGNED_OUT, on)
  }, [load])

  // The second press of a double click or a double tap does nothing on a page, or a sitting's step, that came up under it.
  useEffect(() => {
    const lets = pressGuard()
    const on = (e: MouseEvent) => {
      const phase = document.querySelector<HTMLElement>('.sit')?.dataset.phase ?? ''
      // A press made with a key counts no clicks.
      if (lets({ at: e.timeStamp, x: e.clientX, y: e.clientY, key: e.detail === 0 }, `${location.pathname} ${phase}`)) return
      e.preventDefault()
      e.stopPropagation()
    }
    document.addEventListener('click', on, true)
    return () => document.removeEventListener('click', on, true)
  }, [])

  // A link to a note that someone opened before signing in (kept by the front page) is followed once they are in: the
  // sign-in itself always comes back to Tonight.
  const approved = me?.account?.status === 'approved'
  useEffect(() => {
    if (!approved) return
    let kept: string | null = null
    try { kept = takeLink(sessionStorage, Date.now()) } catch { /* storage off */ }
    if (kept) navigate(kept, true)
  }, [approved])

  return (
    <>
      <SkyDefs />
      <Fallen path={path}>
        <Shell me={me} error={error} onRetry={load} path={path} onMe={setMe} />
      </Fallen>
    </>
  )
}

/** The one error boundary, round every page: a page that falls over says so in a sentence, with a way back to Tonight,
 * instead of leaving the screen empty. Going to another address tries again. */
class Fallen extends Component<{ path: string; children: ReactNode }, { fellAt: string | null }> {
  state: { fellAt: string | null } = { fellAt: null }

  static getDerivedStateFromError() {
    return { fellAt: location.pathname + location.search }
  }

  componentDidUpdate(before: { path: string }) {
    if (this.state.fellAt != null && before.path !== this.props.path) this.setState({ fellAt: null })
  }

  render() {
    if (this.state.fellAt == null) return this.props.children
    return (
      <main className="boot">
        <span className="boot-name"><BlankMark size={44} />Blank</span>
        <p role="alert">Something went wrong on this page.</p>
        <button type="button" className="pill-glass" onClick={() => {
          this.setState({ fellAt: null })
          navigate('/')
        }}>Back to Tonight</button>
      </main>
    )
  }
}

function Shell({ me, error, onRetry, path, onMe }: { me: Me | null; error: string; onRetry: () => void; path: string; onMe: (me: Me) => void }) {
  if (!me) return <Boot error={error} onRetry={onRetry} />
  if (!me.account || me.account.status !== 'approved') return <FrontPage me={me} onMe={onMe} />

  const signedOut = () => {
    onMe({ ...me, account: null })
    navigate('/', true)
  }

  let m: Record<string, string> | null
  if ((m = match(path, '/sit/:topic'))) return <SittingPage key={path} topicId={Number(m.topic)} account={me.account.id} />

  const section = sectionOf(path)
  let page
  if (section === 'sky') page = <SkyPage path={path} />
  else if ((m = match(path, '/topic/:id'))) page = <TopicPage key={m.id} id={Number(m.id)} account={me.account.id} />
  else if ((m = match(path, '/sitting/:id'))) page = <LookBackPage key={m.id} id={Number(m.id)} />
  else if (section === 'new') page = <NewTopic key={path} path={path} account={me.account.id} sample={isSample(me.account)} />
  else if (section === 'topics') page = <TopicsPage />
  else page = <TonightPage />

  return (
    <div className="app" data-section={section ?? undefined}>
      <header className="app-head">
        <Link className="app-brand" to="/"><BlankMark size={38} />Blank</Link>
        <nav className="app-nav" aria-label="Main">
          {SECTIONS.map(s => <Link key={s.id} to={s.to} aria-current={section === s.id ? 'page' : undefined}>{s.label}</Link>)}
        </nav>
        <AccountMenu account={me.account} tidalUrl={me.tidalUrl} onSignedOut={signedOut} />
      </header>
      <div className="app-main">{page}</div>
      <nav className="app-tabs" aria-label="Main">
        {SECTIONS.map(s => (
          <Link key={s.id} to={s.to} aria-current={section === s.id ? 'page' : undefined}>
            <TabIcon id={s.id} />
            {s.tab}
          </Link>
        ))}
      </nav>
    </div>
  )
}

/** Blank starting: the mark, or why it couldn't start (Blank out of reach, or the server's own words) and a way to try
 * again. */
function Boot({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <main className="boot">
      <span className="boot-name"><BlankMark size={44} />Blank</span>
      {error && (
        <>
          <p role="alert">{error}</p>
          <button type="button" className="pill-glass" onClick={onRetry}>Try again</button>
        </>
      )}
    </main>
  )
}

/** The tab bar's icons, from stars-phone. */
function TabIcon({ id }: { id: Section }) {
  const common = { width: 22, height: 22, viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false } as const
  if (id === 'tonight') return <svg {...common} fill="currentColor"><path d="M12 2l1.8 6.6L20 10l-6.2 1.6L12 18l-1.8-6.4L4 10l6.2-1.4z" /></svg>
  if (id === 'sky') {
    return (
      <svg {...common} fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="6" cy="7" r="1.6" /><circle cx="17" cy="5" r="1.6" /><circle cx="12" cy="13" r="1.6" /><circle cx="19" cy="17" r="1.6" />
        <path d="M7.4 7.8l3.4 4M13.4 12.2l4-6.4M13.4 13.8l4.2 2.6" strokeDasharray="1 2" />
      </svg>
    )
  }
  if (id === 'topics') return <svg {...common} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h10" /></svg>
  return <svg {...common} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
}
