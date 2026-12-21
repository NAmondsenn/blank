import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { Camera } from 'lucide-react'
import { api, errorText } from '../../lib/api'
import { clock } from '../../lib/format'
import { hintsFor } from '../../lib/points'
import { wordCount } from '../../lib/sitting'
import { StarMark } from '../../components/stars/Star'
import { useCountdown } from './Controls'
import type { Sitting } from './useSitting'

// Step 3, write: a quiet sky with the star dimmed at the top and one large borderless page, saved as the user types; or on
// paper, the time on paper counting up, or a countdown the user can set (only on screen: the clock keeps going), and a photo
// of the page if the user likes. A round with hints shows its headings as faint labels above; a round on the missed points
// shows where they were from.

/** The write step and its dock, which both make room for the on-screen keyboard while it is up. */
export function Writing({ s }: { s: Sitting }) {
  const keyboard = useKeyboard()
  return (
    <>
      <WriteStep s={s} keyboard={keyboard} />
      <WriteDock s={s} keyboard={keyboard} />
    </>
  )
}

function WriteStep({ s, keyboard }: { s: Sitting; keyboard: number }) {
  const { data, kind, ids, mode } = s
  const points = useMemo(() => data.topic.points.filter(p => ids.includes(p.id)), [data.topic.points, ids])
  // Never a heading that only repeats the topic's name (hintsFor), so a round on the missed points may have none to show.
  const hints = kind === 'hints' || kind === 'missed' ? hintsFor(points, data.topic.name) : []
  const missed = ids.length === 1 ? '1 missed point' : `${ids.length} missed points`
  // Room below the page for the keyboard, so the last line can always be scrolled clear of it and the dock.
  return (
    <main className="sit-main sit-write" style={{ '--kb': `${keyboard}px` } as CSSProperties}>
      {mode === 'typed'
        ? (
          <header className="sit-write-head">
            <SkyStar s={s} />
            <div>
              <h2 className="sit-step">Write it down</h2>
              <p className="sit-lead">Everything you remember about {data.topic.name}, in any order. You mark it next.</p>
            </div>
          </header>
        )
        : <SkyStar s={s} />}
      {(hints.length > 0 || kind === 'missed') && (
        <div className="sit-hints">
          <p className="sit-hints-say">{kind === 'missed' ? (hints.length ? `${missed}, from` : missed) : 'Hints'}</p>
          {hints.length > 0 && <ul>{hints.map(h => <li key={h}>{h}</li>)}</ul>}
        </div>
      )}
      {mode === 'typed' ? <Sheet s={s} /> : <Paper s={s} />}
    </main>
  )
}

/** The topic's star, dimmed, waiting at the top of the page. */
function SkyStar({ s }: { s: Sitting }) {
  const { star, topic } = s.data
  return (
    <div className="sit-skystar" aria-hidden="true">
      <svg viewBox="-90 -90 180 180" focusable="false">
        <StarMark stage={star.stage} x={0} y={0} life={star.life} fade={star.fade} seed={topic.id} />
      </svg>
    </div>
  )
}

/** Where the dock's top is on screen now, above the on-screen keyboard when there is one. */
const dockTop = () => document.querySelector('.sit-dock')?.getBoundingClientRect().top ?? window.innerHeight

function Sheet({ s }: { s: Sitting }) {
  const area = useRef<HTMLTextAreaElement>(null)
  const name = s.data.topic.name
  useEffect(() => { area.current?.focus({ preventScroll: true }) }, [])
  // The page grows with what the user writes; writing at the end keeps the last line clear of the dock.
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
    if (document.activeElement === el && el.selectionEnd === el.value.length) {
      const over = el.getBoundingClientRect().bottom - (dockTop() - 20)
      if (over > 0) window.scrollBy(0, over)
    }
  }, [s.attempt])
  return (
    <>
      <textarea
        ref={area}
        className="sit-sheet"
        value={s.attempt}
        onChange={e => s.write(e.target.value)}
        placeholder={`Everything you remember about ${name}`}
        aria-label={`Everything you remember about ${name}`}
        spellCheck={false}
        rows={6}
      />
    </>
  )
}

const LENGTHS = [null, 5, 10, 15, 20]
const RING = 2 * Math.PI * 92

/** On paper: the time on paper counting up, or a countdown (only on screen), and a photo of the page, made smaller here
 * before it is sent. */
function Paper({ s }: { s: Sitting }) {
  const c = useCountdown(true)
  const heading = useRef<HTMLHeadingElement>(null)
  const [uploading, setUploading] = useState(false)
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

/** How far up the on-screen keyboard reaches, so the dock sits on it (0 with none). */
function useKeyboard() {
  const [inset, setInset] = useState(0)
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const read = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)))
    read()
    vv.addEventListener('resize', read)
    vv.addEventListener('scroll', read)
    return () => {
      vv.removeEventListener('resize', read)
      vv.removeEventListener('scroll', read)
    }
  }, [])
  return inset
}

/** The write dock: typed or on paper, the words so far, and "Mark it". On a phone it rides on the keyboard. */
function WriteDock({ s, keyboard }: { s: Sitting; keyboard: number }) {
  const words = wordCount(s.attempt)
  const typed = s.mode === 'typed'
  return (
    <div className="sit-dock sit-dock-write" data-keyboard={keyboard > 80 || undefined} style={keyboard ? { transform: `translateY(${-keyboard}px)` } : undefined}>
      <div className="sit-seg" role="group" aria-label="How you write it">
        <button type="button" aria-pressed={typed} onClick={() => s.setMode('typed')}>Type it</button>
        <button type="button" aria-pressed={!typed} onClick={() => s.setMode('paper')}>On paper</button>
      </div>
      {typed && <span className="sit-count">{words === 1 ? '1 word' : `${words} words`}<span className="sit-count-more">, saved as you type</span></span>}
      <button type="button" className="pill sit-go" disabled={typed && !words} onClick={s.markIt}>Mark it</button>
    </div>
  )
}
