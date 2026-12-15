import { useState } from 'react'
import { api } from '../lib/api'
import { Mark } from '../components/Logo'

export function SignIn({ preview, onSignedIn }: { preview: boolean; onSignedIn: () => void }) {
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    try { if (preview) { await api.post('/api/preview/sample'); onSignedIn() } } finally { setBusy(false) }
  }
  return (
    <div className="signin">
      <div className="signin-sheet">
        <div className="signin-fade">
          <span /><span /><span />
        </div>
        <Mark size={64} />
        <h1>Blank</h1>
        <p className="signin-line">Read it. Let it go. Write down everything you remember.</p>
        <button className="btn primary big" onClick={go} disabled={busy || !preview}>
          <span className="tidal-dot" /> Continue with Tidal
        </button>
        <p className="signin-small">
          {preview ? 'Preview: signs you in to a demo copy with made-up history.' : 'One account across Tidal, Notes, GetFlashed and Blank.'}
        </p>
      </div>
    </div>
  )
}
