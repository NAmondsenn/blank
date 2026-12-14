import { useEffect, useState } from 'react'
import { api } from './lib/api'
import { match, navigate, usePath } from './lib/router'
import { Wordmark } from './components/Logo'
import { Home } from './pages/Home'
import { NewTopic } from './pages/NewTopic'
import { TopicPage } from './pages/Topic'
import { SittingPage } from './pages/Sitting'
import { SignIn } from './pages/SignIn'

type Me = { account: { id: number; username: string; displayName: string } | null; preview: boolean }

export function App() {
  const [me, setMe] = useState<Me | null>(null)
  const path = usePath()

  useEffect(() => { api.get<Me>('/api/me').then(setMe).catch(() => setMe({ account: null, preview: false })) }, [])

  if (!me) return <div className="boot"><Wordmark /></div>
  if (!me.account) return <SignIn preview={me.preview} onSignedIn={() => api.get<Me>('/api/me').then(setMe)} />

  const signOut = async () => { await api.post('/api/signout'); setMe({ ...me, account: null }); navigate('/', true) }

  let m: Record<string, string> | null
  if ((m = match(path, '/sit/:topic'))) return <SittingPage key={path} topicId={Number(m.topic)} path={path} />
  return (
    <div className="shell">
      <header className="topbar">
        <button className="brand" onClick={() => navigate('/')} aria-label="Home"><Wordmark /></button>
        <nav className="topnav">
          <button className={path === '/' ? 'on' : ''} onClick={() => navigate('/')}>Topics</button>
          <button className={path.startsWith('/new') ? 'on' : ''} onClick={() => navigate('/new')}>New topic</button>
        </nav>
        <div className="me">
          {me.preview && <span className="preview-tag">Preview</span>}
          <button className="avatar" title={`Signed in as ${me.account.displayName}. Sign out`} onClick={signOut}>
            {me.account.displayName.slice(0, 1)}
          </button>
        </div>
      </header>
      <main className="page">
        {(m = match(path, '/topic/:id')) ? <TopicPage key={m.id} id={Number(m.id)} />
          : match(path, '/new') ? <NewTopic path={path} />
          : <Home name={me.account.displayName} />}
      </main>
    </div>
  )
}
