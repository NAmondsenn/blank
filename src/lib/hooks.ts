import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { errorText } from './api'
import type { Size } from './sky'

/** An element's size in CSS pixels, kept up to date; null until it has been laid out. */
export function useSize(ref: RefObject<Element | null>): Size | null {
  const [size, setSize] = useState<Size | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => {
      const r = el.getBoundingClientRect()
      setSize(s => (s && s.w === r.width && s.h === r.height ? s : { w: r.width, h: r.height }))
    }
    read()
    const watch = new ResizeObserver(read)
    watch.observe(el)
    return () => watch.disconnect()
  }, [ref])
  return size
}

/** For a row that scrolls sideways: which of its edges have more past them, to fade ('left', 'right', 'both' or none),
 * kept up to date as it scrolls, as it changes size and as what is in it changes (a chip added, its words longer). */
export function useScrollFade(ref: RefObject<HTMLElement | null>): 'left' | 'right' | 'both' | undefined {
  const [fade, setFade] = useState<'left' | 'right' | 'both' | undefined>()
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => {
      const left = el.scrollLeft > 2
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
      setFade(left && right ? 'both' : left ? 'left' : right ? 'right' : undefined)
    }
    read()
    el.addEventListener('scroll', read, { passive: true })
    const resized = new ResizeObserver(read)
    resized.observe(el)
    const changed = new MutationObserver(read)
    changed.observe(el, { childList: true, subtree: true, characterData: true })
    return () => {
      el.removeEventListener('scroll', read)
      resized.disconnect()
      changed.disconnect()
    }
  }, [ref])
  return fade
}

/** Whether a media query matches, kept up to date. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const list = window.matchMedia(query)
    const change = () => setOn(list.matches)
    change()
    list.addEventListener('change', change)
    return () => list.removeEventListener('change', change)
  }, [query])
  return on
}

/**
 * Asking first, before something that can't be undone (deleting a star, removing a PDF or a template). `ask` opens the
 * question and `keep` closes it; `run` does the thing, and if it is refused (the server's sentence, through errorText)
 * the refusal shows in place of the action, whose button goes. Focus goes where a keyboard expects it: onto the quiet
 * answer ("Keep it", or "Close" once refused, through keepRef) as the question opens and again as a refusal appears, and
 * back onto the button that asked (askRef) once it closes.
 */
export function useAskFirst() {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const askRef = useRef<HTMLButtonElement>(null)
  const keepRef = useRef<HTMLButtonElement>(null)
  const wasAsking = useRef(false)

  useEffect(() => {
    if (asking) keepRef.current?.focus()
    else if (wasAsking.current) askRef.current?.focus()
    wasAsking.current = asking
  }, [asking, error])

  const ask = () => {
    setError('')
    setAsking(true)
  }
  const keep = () => {
    setError('')
    setAsking(false)
  }
  /** Does it; on success the caller moves on (the row goes, or the page), so busy stays until then. */
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }
  return { asking, busy, error, ask, keep, run, askRef, keepRef }
}
