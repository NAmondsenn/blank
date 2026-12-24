import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Check } from 'lucide-react'

/** A step of the four: open while it is the one to do, then a line saying what was chosen and a way to change it. Its
 * heading takes keyboard focus as it opens after a choice, so the next step is where a keyboard and a reader are.
 * `ticked`: open, with its number ticked, as it says that all is done. */
export function Step({ n, title, done, ticked, summary, onChange, focus, children }: {
  n: number; title: string; done: boolean; ticked?: boolean; summary?: ReactNode; onChange?: () => void; focus: boolean; children: ReactNode
}) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focus && !done) headingRef.current?.focus()
  }, [focus, done])
  return (
    <section className="nt-step" data-done={done || undefined} data-ticked={ticked || undefined} aria-labelledby={`nt-step-${n}`}>
      <header className="nt-step-head">
        <span className="nt-step-n" aria-hidden="true">{done || ticked ? <Check size={15} /> : n}</span>
        <h2 id={`nt-step-${n}`} ref={headingRef} tabIndex={-1}>{title}</h2>
        {done && summary && <span className="nt-step-summary">{summary}</span>}
        {done && onChange && <button type="button" className="nt-change" onClick={onChange}>Change<span className="sr-only"> {title.toLowerCase()}</span></button>}
      </header>
      {/* Kept while done, only hidden, so changing a step comes back to it as it was left (the PDF open, its slides picked). */}
      <div className="nt-step-body" hidden={done}>{children}</div>
    </section>
  )
}
