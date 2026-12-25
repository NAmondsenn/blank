import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, Camera } from 'lucide-react'
import { api, errorText } from '../../lib/api'
import { clock } from '../../lib/format'
import { hintsFor } from '../../lib/points'
import { wordCount } from '../../lib/sitting'
import { useCountdown } from './Controls'
import type { Sitting } from './useSitting'

// Step 3, write: a quiet sky and one large page, saved as the user types; or on paper, the time on paper counting up, or a
// countdown the user can set (only on screen: the clock keeps going), and a photo of the page if the user likes. A round
// with hints shows its headings as faint labels above; a round on the missed points shows where they were from. A star
// tested before starts here, from memory, with "Read it first" on the page until something is written.

/** The write step. `oneScreen`: it has just the screen, as on a phone, and the sheet scrolls inside itself. */
export function WriteStep({ s, oneScreen }: { s: Sitting; oneScreen: boolean }) {
  const { data, kind, ids, mode } = s
  const points = useMemo(() => data.topic.points.filter(p => ids.includes(p.id)), [data.topic.points, ids])
  // Never a heading that only repeats the topic's name (hintsFor), so a round on the missed points may have none to show.
  const hints = kind === 'hints' || kind === 'missed' ? hintsFor(points, data.topic.name) : []
  const missed = ids.length === 1 ? '1 missed point' : `${ids.length} missed points`
  return (
    <main className="sit-main sit-write">
      {mode === 'typed' && (
        <header className="sit-write-head">
          <h2 className="sit-step">Write it down</h2>
          <p className="sit-lead">{s.fromMemory ? 'From memory first: everything' : 'Everything'} you remember about {data.topic.name}, in any order. You mark it next.</p>
        </header>
      )}
      {(hints.length > 0 || kind === 'missed') && (
        <div className="sit-hints">
          <p className="sit-hints-say">{kind === 'missed' ? (hints.length ? `${missed}, from` : missed) : 'Hints'}</p>
          {hints.length > 0 && <ul>{hints.map(h => <li key={h}>{h}</li>)}</ul>}
        </div>
      )}
      {mode === 'typed' ? <Sheet s={s} oneScreen={oneScreen} /> : <Paper s={s} />}
    </main>
  )
}

/** Where the dock's top is on screen now. */
const dockTop = () => document.querySelector('.sit-dock')?.getBoundingClientRect().top ?? window.innerHeight

function Sheet({ s, oneScreen }: { s: Sitting; oneScreen: boolean }) {
  const area = useRef<HTMLTextAreaElement>(null)
  const ask = `Everything you remember about ${s.data.topic.name}`
  // Ready to write, or after a reload to carry on, at the end of what is there.
  useLayoutEffect(() => {
    const el = area.current
    el?.focus({ preventScroll: true })
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [])
  // The page grows with what the user writes, or on one screen the sheet scrolls; writing at the end keeps the last line
  // clear of the dock. Measuring the words makes the page short for a moment, which would lose the user's place in a long
  // one: it is put back.
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const atEnd = document.activeElement === el && el.selectionEnd === el.value.length
    if (oneScreen) {
      el.style.height = ''
      if (atEnd) el.scrollTop = el.scrollHeight
      return
    }
    const place = window.scrollY
    el.style.minHeight = '0'
    el.style.height = '0'
    const words = el.scrollHeight
    el.style.minHeight = ''
    el.style.height = `${words}px`
    window.scrollTo(0, place)
    const over = el.getBoundingClientRect().top + words - (dockTop() - 20)
    if (atEnd && over > 0) window.scrollBy(0, over)
  }, [s.attempt, oneScreen])
  // On one screen the sheet changes height as the keyboard comes and goes, which can leave the line the user is on, one
  // tapped low down or the last, out of view: it comes back into it. As they type the browser keeps it there.
  useEffect(() => {
    const el = area.current
    if (!el || !oneScreen) return
    const watch = new ResizeObserver(() => showLine(el))
    watch.observe(el)
    return () => watch.disconnect()
  }, [oneScreen])
  return (
    <div className="sit-sheet-room">
      <textarea
        ref={area}
        className="sit-sheet"
        value={s.attempt}
        onChange={e => s.write(e.target.value)}
        placeholder={ask}
        aria-label={ask}
        spellCheck={false}
        rows={6}
      />
      {/* On the empty page, under its placeholder, whose room its words hold here however many lines they take. */}
      {s.canReadFirst && <div className="sit-sheet-empty"><span aria-hidden="true">{ask}</span><ReadFirst s={s} /></div>}
    </div>
  )
}

/** Scrolls the sheet so that the line the caret is on is in view. A text box doesn't say where its caret is, so the words
 * up to it are laid out once more, unseen, in the same type and width. */
function showLine(el: HTMLTextAreaElement) {
  const look = getComputedStyle(el)
  const copy = document.createElement('div')
  Object.assign(copy.style, {
    position: 'absolute', visibility: 'hidden', boxSizing: 'border-box', width: `${el.clientWidth}px`, padding: look.padding,
    fontFamily: look.fontFamily, fontSize: look.fontSize, fontWeight: look.fontWeight, lineHeight: look.lineHeight, letterSpacing: look.letterSpacing,
    whiteSpace: 'pre-wrap', overflowWrap: 'break-word',
  })
  copy.textContent = `${el.value.slice(0, el.selectionEnd)}\u200b`
  document.body.append(copy)
  const bottom = copy.offsetHeight
  copy.remove()
  const top = bottom - parseFloat(look.paddingBottom) - parseFloat(look.lineHeight) - parseFloat(look.paddingTop)
  if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight
  else if (top < el.scrollTop) el.scrollTop = top
}

/** For a star tested before, the way to its material: this sitting then lights it but doesn't make it last longer. */
function ReadFirst({ s }: { s: Sitting }) {
  return <button type="button" className="pill-glass sit-read-first" onClick={s.readFirst}><BookOpen size={17} aria-hidden="true" /> Read it first</button>
}

const LENGTHS = [null, 5, 10, 15, 20]
const RING = 2 * Math.PI * 92

/** On paper: the time on paper counting up, or a countdown (only on screen), and a photo of the page, made smaller here
 * before it is sent. */
function Paper({ s }: { s: Sitting }) {
  const c = useCountdown(true)
  const heading = useRef<HTMLHeadingElement>(null)
  const { sendingPhoto: uploading, setSendingPhoto: setUploading } = s
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])

  // Whatever stops it is said as sentences: a file that isn't a picture it can read, or the upload's own reason.
  const take = async (file: File) => {
    setUploading(true)
    setError('')
    try {
      let blob: Blob
      try { blob = await shrink(file) } catch {
        setError("The photo wasn't added. It couldn't be read as a picture.")
        return
      }
      const { file: name } = await api.upload<{ file: string }>('/api/uploads?kind=photo', blob, 'image/jpeg')
      s.setPhoto({ name, url: URL.createObjectURL(blob) })
    } catch (e) { setError(`The photo wasn't added. ${errorText(e)}`) } finally { setUploading(false) }
  }

  const running = c.length != null && !c.over
  const angle = ((-90 + 360 * c.share) * Math.PI) / 180
  return (
    <div className="sit-paper">
      <h2 className="sit-step" ref={heading} tabIndex={-1}>Write it on paper</h2>
      {s.canReadFirst && <ReadFirst s={s} />}
      <div className="sit-ring" data-over={c.over || undefined}>
        <svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">
          <circle className="sit-ring-track" cx="100" cy="100" r="92" />
          {running && (
            <>
              <circle className="sit-ring-left" cx="100" cy="100" r="92" style={{ strokeDasharray: `${c.share * RING} ${RING}` }} />
              <circle className="sit-ring-head" cx={100 + 92 * Math.cos(angle)} cy={100 + 92 * Math.sin(angle)} r="3.2" />
            </>
          )}
        </svg>
        <div className="sit-ring-words" role="timer">
          <strong>{running ? clock(c.left ?? 0) : clock(c.elapsed)}</strong>
          <small>{c.over ? "Time's up. Finish your thought, the clock keeps counting." : c.length ? 'left' : 'writing'}</small>
        </div>
      </div>
      <div className="sit-lengths" role="group" aria-label="Countdown">
        <span className="sit-lengths-say">Countdown</span>
        {LENGTHS.map(m => (
          <button key={m ?? 0} type="button" className="sit-chip" aria-pressed={c.length === m} onClick={() => c.start(m)}>{m ? `${m} min` : 'Off'}</button>
        ))}
      </div>
      <div className="sit-photo">
        {s.photo ? (
          <figure className="sit-photo-shot">
            <img src={s.photo.url} alt="Your page" />
            <button type="button" className="sit-link" onClick={() => s.setPhoto(null)}>Remove the photo</button>
          </figure>
        ) : (
          <button type="button" className="pill-glass" disabled={uploading} onClick={() => input.current?.click()}>
            <Camera size={17} aria-hidden="true" /> {uploading ? 'Uploading…' : 'Add a photo of your page (optional)'}
          </button>
        )}
        <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={e => { const f = e.target.files?.[0]; if (f) take(f); e.target.value = '' }} />
        {error && <p className="sit-error" role="alert">{error}</p>}
      </div>
    </div>
  )
}

async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return new Promise((ok, bad) => canvas.toBlob(b => (b ? ok(b) : bad(new Error('No JPEG from the canvas'))), 'image/jpeg', 0.85))
}

/** The write dock: typed or on paper, the words so far, and "Mark it". */
export function WriteDock({ s }: { s: Sitting }) {
  const words = wordCount(s.attempt)
  const typed = s.mode === 'typed'
  return (
    <div className="sit-dock sit-dock-write">
      <div className="sit-seg" role="group" aria-label="How you write it">
        <button type="button" aria-pressed={typed} onClick={() => s.setMode('typed')}>Type it</button>
        <button type="button" aria-pressed={!typed} onClick={() => s.setMode('paper')}>On paper</button>
      </div>
      {typed && <span className="sit-count">{words === 1 ? '1 word' : `${words} words`}<span className="sit-count-more">, saved as you type</span></span>}
      <button type="button" className="pill sit-go" disabled={(typed && !words) || s.sendingPhoto} onClick={s.markIt}>{s.sendingPhoto ? 'Adding the photo…' : 'Mark it'}</button>
    </div>
  )
}
