import { useEffect, useState } from 'react'
import { api, errorText } from '../lib/api'
import { useMedia } from '../lib/hooks'
import { navigate } from '../lib/router'
import { previewFigures, signinMessage, skySummary, waitingName, withoutSignin } from '../lib/front'
import type { PreviewFigures } from '../lib/front'
import { SKY_INTRO } from '../lib/sky'
import type { Me, PreviewData } from '../lib/types'
import { BlankMark } from '../components/stars/Brand'
import { NightSky } from '../components/stars/NightSky'
import { SkyMap } from '../components/stars/SkyMap'
import { StarIcon } from '../components/stars/Star'
import './front.css'

// The front page, like Tidal's: what a visitor sees before signing in. A made-up sky, drawn as a signed-in one is (its
// names show, since none of it is real; never any account's: GET /api/preview), with its numbers, and where the main
// content starts the sign-in card: Sign in with Tidal, Google when Tidal offers it, a new Tidal account, and in the
// preview the sample. An account waiting for approval sees the waiting card in its place, in Notes' words, and Blank
// opens by itself once Tidal approves it. A declined account is never named (ruling R10): it sees the plain front page.

const CHECK_EVERY = 30_000

export function FrontPage({ me, onMe }: { me: Me; onMe: (me: Me) => void }) {
  const waiting = me.account?.status === 'pending' ? me.account : null
  const [message] = useState(() => signinMessage(location.search))
  const { data, failed } = usePreview()

  // The sign-in's words are read once, then leave the address, so a reload doesn't say them again.
  useEffect(() => {
    const here = location.pathname + location.search
    const clean = withoutSignin(here)
    if (clean !== here) navigate(clean, true)
  }, [])

  return (
    <div className="fp">
      <div className="fp-night" aria-hidden="true"><NightSky /></div>
      <header className="app-head fp-head">
        <span className="app-brand"><BlankMark size={38} />Blank</span>
        {waiting && <SignOut me={me} onMe={onMe} />}
      </header>
      <main className="fp-hero">
        <div className="fp-title">
          <p className="fp-eyebrow">Preview · made-up data</p>
          <h1>Blank</h1>
          <p className="fp-line">{SKY_INTRO}</p>
        </div>
        <div className="fp-sky">
          <SkyWindow data={data} failed={failed} />
        </div>
        <div className="fp-cardslot">
          {waiting
            ? <WaitingCard name={waitingName(waiting)} onMe={onMe} />
            : <SignInCard preview={me.preview} message={message} onMe={onMe} />}
        </div>
      </main>
      {data && <Numbers figures={previewFigures(data)} />}
    </div>
  )
}

/** The made-up sky and its numbers from GET /api/preview, loaded once. */
function usePreview() {
  const [data, setData] = useState<PreviewData | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    api.get<PreviewData>('/api/preview')
      .then(d => { if (live) setData(d) })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [])
  return { data, failed }
}

/** The sky's window: the made-up sky with its dying stars and supernovas named, a quiet clear sky while there are no
 * stars, or a line while it loads or can't. */
function SkyWindow({ data, failed }: { data: PreviewData | null; failed: boolean }) {
  // On a phone the window is too small for names across its lines: there it shows the stars alone (review M2).
  const phone = useMedia('(max-width: 760px)')
  if (!data) {
    return (
      <div className="fp-window">
        <p className="fp-wait-line" aria-live="polite">{failed ? 'The preview is not available right now.' : 'Loading the preview…'}</p>
      </div>
    )
  }
  if (!data.stars.length) {
    return (
      <div className="fp-window">
        <p className="fp-clear">No stars in this sky yet.</p>
      </div>
    )
  }
  return (
    <div className="fp-window">
      <SkyMap stars={data.stars} subjects={data.subjects} interactive={false} camera="fixed" labels={phone ? 'none' : 'urgent'} tags="code" label={skySummary(data)} />
    </div>
  )
}

/** Signing in: full-page links to Tidal (never a form: the page's form-action allows only Blank itself), and in the
 * preview the sample. */
function SignInCard({ preview, message, onMe }: { preview: boolean; message: string | null; onMe: (me: Me) => void }) {
  const [google, setGoogle] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    api.get<{ google: boolean }>('/api/auth-options')
      .then(o => { if (live) setGoogle(o.google === true) })
      .catch(() => undefined) // without the answer, Google is simply not offered
    return () => { live = false }
  }, [])

  const sample = async () => {
    setBusy(true)
    setError('')
    try {
      await api.post('/api/preview/sample')
      onMe(await api.get<Me>('/api/me'))
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <section className="fp-card" aria-labelledby="fp-card-title">
      <h2 id="fp-card-title" className="sr-only">Sign in</h2>
      {message && <p className="fp-note" role="alert">{message}</p>}
      <a className="pill fp-btn" href="/auth/start?via=password">Sign in with Tidal</a>
      {google && <a className="pill-glass fp-btn" href="/auth/start?via=google">Continue with Google</a>}
      <a className="fp-quiet" href="/auth/start?via=signup">Create a Tidal account</a>
      <p className="fp-fine">Blank uses your Tidal account.</p>
      {preview && (
        <div className="fp-sample">
          <button type="button" className="pill-glass fp-btn" disabled={busy} onClick={sample}>
            {busy ? 'Opening the sample…' : 'Look around with sample data'}
          </button>
          {error && <p className="fp-error" role="alert">{error}</p>}
        </div>
      )}
    </section>
  )
}

/** Waiting for approval, in Notes' words; Blank asks again every 30 seconds while the page is visible, and at once when it
 * comes back, and opens once the answer is anything but still waiting (approved opens Blank; signed out or declined shows
 * the plain front page). As Tidal's card does (pages M6). */
function WaitingCard({ name, onMe }: { name: string; onMe: (me: Me) => void }) {
  // The words go in after mount, so the live region announces them.
  const [shown, setShown] = useState(false)
  useEffect(() => setShown(true), [])
  useEffect(() => {
    let live = true
    // A slow answer is not stacked on by the next check.
    let asking = false
    const check = async () => {
      if (!live || asking || document.visibilityState !== 'visible') return
      asking = true
      try {
        const next = await api.get<Me>('/api/me')
        if (live && next.account?.status !== 'pending') {
          live = false
          window.clearInterval(timer)
          onMe(next)
        }
      } catch {
        // Out of reach for now: the next check asks again.
      } finally {
        asking = false
      }
    }
    const timer = window.setInterval(() => void check(), CHECK_EVERY)
    const onVisible = () => void check()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      live = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [onMe])

  return (
    <section className="fp-card fp-waiting" aria-label="Waiting for approval">
      <div role="status">
        {shown && (
          <p>
            Thanks for signing up, {name}. New sign-ups require admin approval. You will be signed in automatically once
            your account has been approved. In the meantime, you can view the live preview.
          </p>
        )}
      </div>
    </section>
  )
}

/** For an account waiting for approval: where it stands, and signing this device out. */
function SignOut({ me, onMe }: { me: Me; onMe: (me: Me) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const signOut = async () => {
    setBusy(true)
    setError('')
    try {
      await api.post('/api/logout')
      onMe({ ...me, account: null })
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }
  return (
    <div className="fp-actions">
      <span className="fp-status">Waiting for approval</span>
      <button type="button" className="pill-glass" disabled={busy} onClick={signOut}>Sign out</button>
      {error && <p className="fp-error fp-head-error" role="alert">{error}</p>}
    </div>
  )
}

/** The sky's numbers: how many stars are in each stage of a star's life, with what the stage means, and this week's
 * revising. */
function Numbers({ figures }: { figures: PreviewFigures }) {
  return (
    <section className="fp-numbers" aria-labelledby="fp-numbers-title">
      <h2 id="fp-numbers-title" className="sr-only">The sky in numbers</h2>
      <div className="fp-panel fp-stages">
        <div className="fp-stages-head">
          <p className="fp-label">In the sky now</p>
          <p className="fp-total">{figures.total === 1 ? '1 star' : `${figures.total} stars`}</p>
        </div>
        <ul>
          {figures.stages.map(s => (
            <li key={s.stage} data-stage={s.stage}>
              <StarIcon stage={s.stage} size={30} />
              <b>{s.count}</b>
              <span className="fp-stage-name">{s.label}</span>
              <span className="fp-stage-means">{s.means}</span>
            </li>
          ))}
        </ul>
      </div>
      <dl className="fp-panel fp-week">
        {figures.week.map(w => (
          <div key={w.label}>
            <dt>{w.label}</dt>
            <dd>{w.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
