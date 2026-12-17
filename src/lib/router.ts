import { createElement, useEffect, useState } from 'react'
import type { AnchorHTMLAttributes, MouseEvent } from 'react'

// A tiny history router: paths are the whole of the app's navigation.
export function navigate(to: string, replace = false) {
  if (to === location.pathname + location.search) return
  history[replace ? 'replaceState' : 'pushState'](null, '', to)
  window.dispatchEvent(new Event('blank:navigate'))
  window.scrollTo(0, 0)
}

export function usePath() {
  const [path, setPath] = useState(location.pathname + location.search)
  useEffect(() => {
    const on = () => setPath(location.pathname + location.search)
    window.addEventListener('popstate', on)
    window.addEventListener('blank:navigate', on)
    return () => { window.removeEventListener('popstate', on); window.removeEventListener('blank:navigate', on) }
  }, [])
  return path
}

/** The parts of `path` named in `pattern` (`/topic/:id`), decoded, or null when it doesn't match. A part that can't be
 * decoded (a stray % in a pasted address) matches nothing, so the address is one the app doesn't know, never an error
 * that empties the page. */
export function match(path: string, pattern: string): Record<string, string> | null {
  const [pathname] = path.split('?')
  const a = pathname.split('/').filter(Boolean)
  const b = pattern.split('/').filter(Boolean)
  if (a.length !== b.length) return null
  const out: Record<string, string> = {}
  for (let i = 0; i < b.length; i++) {
    if (b[i].startsWith(':')) {
      try { out[b[i].slice(1)] = decodeURIComponent(a[i]) } catch { return null }
    } else if (b[i] !== a[i]) return null
  }
  return out
}

export function query(path: string) {
  return new URLSearchParams(path.split('?')[1] || '')
}

/** A link to a page of the app: a real <a>, so it can open in a new tab, followed here without loading the page again.
 * replace: take the place of this page in the history (for a view of the same page). */
export function Link({ to, replace, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string; replace?: boolean }) {
  return createElement('a', {
    ...rest,
    href: to,
    onClick: (e: MouseEvent<HTMLAnchorElement>) => {
      onClick?.(e)
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      e.preventDefault()
      navigate(to, replace)
    },
  })
}
