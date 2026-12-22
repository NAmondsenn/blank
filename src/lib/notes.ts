// Notes from Notes, as New topic reads them: the list in the order it is shown,
// the deep link Notes' "Test me on this" opens (/new?notes=<id>&heading=<text>), the heading it names found in the note,
// and the link kept while someone signs in first. Pure, so test/notes-pick.test.mjs runs this file in Node with type
// stripping (only erasable syntax here).
import type { Block, NotesListItem } from './types'

/** The subject's notes first (those whose notebook Tidal links to it), then every other note, each in the order given
 * (newest first). */
export function notesInOrder(notes: NotesListItem[], subjectId: number) {
  return { here: notes.filter(n => n.subjectId === subjectId), other: notes.filter(n => n.subjectId !== subjectId) }
}

/** The notes whose title or notebook holds every word of `find` (any case); all of them when it is empty. */
export function notesFound(notes: NotesListItem[], find: string) {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return notes
  return notes.filter(n => {
    const text = `${n.title} ${n.notebook}`.toLowerCase()
    return words.every(w => text.includes(w))
  })
}

const NOTE_ID = /^[\w.:-]{1,200}$/

/** The note and heading a link to New topic names (/new?notes=<id>&heading=<text>), or null when it names none. */
export function notesLink(path: string): { id: string; heading: string | null } | null {
  const [pathname, search = ''] = path.split('#')[0].split('?')
  if (pathname.replace(/\/+$/, '') !== '/new') return null
  const q = new URLSearchParams(search)
  const id = q.get('notes')
  if (!id || !NOTE_ID.test(id)) return null
  const heading = q.get('heading')?.trim()
  return { id, heading: heading || null }
}

const same = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()

/** The note's heading that `heading` names (as Notes wrote it: any case and spacing), or null when it has none. The first
 * of two that read the same, whose words are its section's key (points.ts headingRanges). */
export function headingIn(blocks: Block[], heading: string | null): string | null {
  if (!heading) return null
  const wanted = same(heading)
  const found = blocks.find(b => b.type === 'heading' && same(b.text) === wanted)
  return found && found.type === 'heading' ? found.text : null
}

// ---------- the link kept through signing in ----------

/** Where a link to a note is kept while someone signs in (the sign-in comes back to the front page, not the link). */
export const KEPT_LINK = 'blank:after-sign-in'
/** How long a kept link waits for the sign-in to finish: longer, and it is from another visit. */
export const KEPT_FOR_MS = 15 * 60_000

type Kept = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** Keeps `path` for after signing in when it is a link to a note; anything else is not kept. */
export function keepLink(storage: Kept, path: string, now: number) {
  if (!notesLink(path)) return
  try { storage.setItem(KEPT_LINK, JSON.stringify({ path, at: now })) } catch { /* storage off */ }
}

/** The link kept for after signing in, once (it is taken out), or null when there is none or it is too old. */
export function takeLink(storage: Kept, now: number): string | null {
  let kept: unknown
  try {
    kept = JSON.parse(storage.getItem(KEPT_LINK) ?? 'null')
    storage.removeItem(KEPT_LINK)
  } catch { return null }
  if (typeof kept !== 'object' || kept === null) return null
  const { path, at } = kept as { path?: unknown; at?: unknown }
  if (typeof path !== 'string' || typeof at !== 'number' || now - at > KEPT_FOR_MS || now < at) return null
  return notesLink(path) ? path : null
}
