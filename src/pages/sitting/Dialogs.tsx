import { useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { endText } from '../../lib/sitting'

// A sitting's two questions, as modal dialogs: focus goes to the answer that changes nothing (data-safe), Escape gives
// that answer, and focus goes back where it was once answered.

function Ask({ title, children, onCancel }: { title: string; children: ReactNode; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useLayoutEffect(() => {
    const dialog = ref.current
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (dialog && !dialog.open) dialog.showModal()
    // Opening a dialog focuses its first button; the safe answer goes first instead.
    dialog?.querySelector<HTMLElement>('[data-safe]')?.focus()
    return () => {
      if (dialog?.open) dialog.close()
      before?.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog ref={ref} className="sit-ask" aria-labelledby={titleId} onCancel={e => { e.preventDefault(); onCancel() }}>
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  )
}

/** After 25 minutes with nothing happening (outside reading and paper): the clock is still counting. */
export function StillRevising({ onStopped, onStill }: { onStopped: () => void; onStill: () => void }) {
  return (
    <Ask title="Still revising?" onCancel={onStill}>
      <p>Nothing's happened on this page for a while. The clock is still counting.</p>
      <div className="sit-ask-go">
        <button type="button" className="pill-glass" onClick={onStopped}>I'd stopped, take that time off</button>
        <button type="button" className="pill" data-safe onClick={onStill}>Yes, still going</button>
      </div>
    </Ask>
  )
}

/** Close: ending the sitting saves what has been marked; this round's attempt goes. */
export function EndDialog({ rounds, onKeep, onEnd }: { rounds: number; onKeep: () => void; onEnd: () => void }) {
  return (
    <Ask title="End this sitting?" onCancel={onKeep}>
      <p>{endText(rounds)}</p>
      <div className="sit-ask-go">
        <button type="button" className="pill-glass" data-safe onClick={onKeep}>Keep going</button>
        <button type="button" className="pill" onClick={onEnd}>End the sitting</button>
      </div>
    </Ask>
  )
}
