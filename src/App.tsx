import { useEffect, useState } from 'react'
import { api } from './lib/api'
import { Link, match, navigate, usePath } from './lib/router'
import type { Me } from './lib/types'
import { BlankMark, Wordmark } from './components/Logo'
import { SkyDefs } from './components/stars/SkyDefs'
import { NewTopic } from './pages/NewTopic'
import { TopicPage } from './pages/Topic'
import { SittingPage } from './pages/Sitting'
import { SignIn } from './pages/SignIn'
import { SkyPage } from './pages/Sky'
import './styles/shell.css'

// The app around the pages: who is signed in, the routes, the header on wider screens (stars-home) and the tab bar on a
// phone (stars-phone). The star drawings' shared defs are mounted once, here, for every page.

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
  if (match(path, '/topics') || match(path, '/topic/:id')) return 'topics'
  if (match(path, '/new')) return 'new'
  return null
}

export function App() {
  const [me, setMe] = useState<Me | null>(null)
  const path = usePath()

  useEffect(() => {
    api.get<Me>('/api/me').then(setMe).catch(() => setMe({ account: null, tidalUrl: '', preview: false }))
  }, [])

  return (
    <>
      <SkyDefs />
      <Shell me={me} path={path} onMe={setMe} />
    </>
  )
}

function Shell({ me, path, onMe }: { me: Me | null; path: string; onMe: (me: Me) => void }) {
  if (!me) return <div className="boot"><Wordmark /></div>
  if (!me.account) return <SignIn preview={me.preview} onSignedIn={() => api.get<Me>('/api/me').then(onMe)} />

  const signOut = async () => {
    await api.post('/api/logout')
    onMe({ ...me, account: null })
    navigate('/', true)
  }

  let m: Record<string, string> | null
  if ((m = match(path, '/sit/:topic'))) return <SittingPage key={path} topicId={Number(m.topic)} path={path} />

  const section = sectionOf(path)
  const name = me.account.displayName || me.account.username
  let page
  if (section === 'sky') page = <SkyPage path={path} />
  else if ((m = match(path, '/topic/:id'))) page = <main className="page"><TopicPage key={m.id} id={Number(m.id)} /></main>
  else if (section === 'new') page = <main className="page"><NewTopic path={path} /></main>
  else page = <Soon title={section === 'topics' ? 'Topics' : 'Tonight'} />

  return (
    <div className="app" data-section={section ?? undefined}>
      <header className="app-head">
        <Link className="app-brand" to="/"><BlankMark size={38} />Blank</Link>
        <nav className="app-nav" aria-label="Main">
          {SECTIONS.map(s => <Link key={s.id} to={s.to} aria-current={section === s.id ? 'page' : undefined}>{s.label}</Link>)}
        </nav>
        <button type="button" className="app-avatar" aria-label={`Signed in as ${name}. Sign out`} title={`Signed in as ${name}. Sign out`} onClick={signOut}>
          {name.slice(0, 1).toUpperCase()}
        </button>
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

// Tonight and the topics list are rebuilt next; until then they point to the sky.
function Soon({ title }: { title: string }) {
  return (
    <main className="app-soon">
      <h1>{title}</h1>
      <p>This page is being rebuilt. Your sky is ready.</p>
      <Link className="pill" to="/sky">Open your sky</Link>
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
