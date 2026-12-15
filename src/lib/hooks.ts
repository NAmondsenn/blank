import { useEffect, useLayoutEffect, useState } from 'react'
import type { RefObject } from 'react'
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
