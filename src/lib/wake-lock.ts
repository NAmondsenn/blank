import { useEffect } from 'react'

/**
 * Keeps the screen on while `on`, where the browser offers a screen wake lock (ruling R27): a phone laid down beside the
 * paper would otherwise sleep, and with it the page's activity. A hidden page loses its lock, so it is asked for again
 * each time the page is in view; it is let go when `on` ends. A browser that refuses, or has none, is left be.
 */
export function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let asking = false
    let gone = false
    const take = () => {
      if (gone || asking || document.visibilityState !== 'visible' || (lock && !lock.released)) return
      asking = true
      navigator.wakeLock.request('screen')
        .then(l => {
          if (gone) l.release().catch(() => {})
          else lock = l
        })
        .catch(() => { /* refused: the screen may sleep */ })
        .finally(() => { asking = false })
    }
    take()
    document.addEventListener('visibilitychange', take)
    return () => {
      gone = true
      document.removeEventListener('visibilitychange', take)
      lock?.release().catch(() => {})
    }
  }, [on])
}
