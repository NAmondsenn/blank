import { useEffect, useId, useRef, useState } from 'react'
import { ExternalLink, LogOut } from 'lucide-react'
import { api, errorText } from '../../lib/api'
import { isSample } from '../../lib/front'
import { blankKeys } from '../../lib/sitting'
import type { Me } from '../../lib/types'

// The account menu behind the avatar in the header: who is signed in and how, a way to Tidal, and signing this device
// out. A sample account (the preview's) says so, and leaving it signs out the same way. A disclosure: the button opens
// it, and Escape, a tap elsewhere or the button again closes it.

type Account = NonNullable<Me['account']>

export function AccountMenu({ account, tidalUrl, onSignedOut }: { account: Account; tidalUrl: string; onSignedOut: () => void }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const id = `${useId().replace(/[^\w-]/g, '')}-account`
  const sample = isSample(account)
  const name = account.displayName || account.username

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      buttonRef.current?.focus()
    }
    // Focus leaving the menu by Tab closes it too.
    const leave = (e: FocusEvent) => {
      if (e.relatedTarget && !rootRef.current?.contains(e.relatedTarget as Node)) setOpen(false)
    }
    const root = rootRef.current
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', key)
    root?.addEventListener('focusout', leave)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', key)
      root?.removeEventListener('focusout', leave)
    }
  }, [open])

  const signOut = async () => {
    setBusy(true)
    setError('')
    try {
      await api.post('/api/logout')
      // What this browser kept for Blank (rounds under way and their drafts, any account's) goes too, so the next person
      // on a shared device finds nothing of the user's.
      try {
        for (const key of blankKeys(Object.keys(localStorage))) localStorage.removeItem(key)
      } catch { /* storage off */ }
      onSignedOut()
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <div className="acct" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="app-avatar"
        aria-expanded={open}
        aria-controls={id}
        aria-label={`Your account, ${name}`}
        onClick={() => {
          setOpen(o => !o)
          setError('')
        }}
      >
        {name.slice(0, 1).toUpperCase()}
      </button>
      {open && (
        <div id={id} className="acct-menu" role="group" aria-label="Your account">
          <p className="acct-name">{name}</p>
          <p className="acct-how">{sample ? 'Sample data' : 'Signed in with Tidal'}</p>
          <div className="acct-actions">
            {!sample && tidalUrl && (
              <a className="acct-item" href={tidalUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={17} aria-hidden="true" />
                Open Tidal
              </a>
            )}
            <button type="button" className="acct-item" disabled={busy} onClick={signOut}>
              <LogOut size={17} aria-hidden="true" />
              {sample ? 'Leave the sample' : 'Sign out'}
            </button>
          </div>
          {error && <p className="acct-error" role="alert">{error}</p>}
        </div>
      )}
    </div>
  )
}
