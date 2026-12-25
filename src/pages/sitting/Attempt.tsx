import { useLayoutEffect, useRef, useState } from 'react'
import { useMedia } from '../../lib/hooks'

/** What was written in a round, as marking and looking back at a sitting show it: the words as they were laid out, the photo
 * of the page, or a line where there is neither. On a phone it sits above the points, folded to a few lines. */
export function Attempt({ title, text, photo, none }: { title: string; text: string; photo: string | null; none: string }) {
  const [open, setOpen] = useState(false)
  const [long, setLong] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  const stacked = useMedia('(max-width: 899px)')
  // Whether it runs past its folded height: read again as it lays out (fonts, a photo loading, a turned phone).
  useLayoutEffect(() => {
    const el = body.current
    if (!el || !stacked) {
      setLong(false)
      return
    }
    const read = () => setLong(el.scrollHeight > el.clientHeight + 2)
    read()
    const watch = new ResizeObserver(read)
    watch.observe(el)
    for (const part of el.children) watch.observe(part)
    return () => watch.disconnect()
  }, [stacked, text, photo])
  return (
    <section className="sit-attempt" aria-labelledby="sit-attempt-title" data-open={open || !stacked || undefined} data-long={long || undefined}>
      <h2 id="sit-attempt-title">{title}</h2>
      <div className="sit-attempt-body" ref={body}>
        {text && <p className="sit-attempt-text">{text}</p>}
        {photo && <img className="sit-attempt-photo" src={photo} alt="Your page" />}
        {none && <p className="sit-attempt-none">{none}</p>}
      </div>
      {stacked && (long || open) && (
        <button type="button" className="sit-link sit-fold" aria-expanded={open} onClick={() => setOpen(o => !o)}>
          {open ? 'Fold it away' : 'Show all of it'}
        </button>
      )}
    </section>
  )
}
