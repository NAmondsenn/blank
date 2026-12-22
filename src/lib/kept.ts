// What the page keeps in this browser as the user goes (a round under way, its draft, a note being written), so that a
// reload, a dropped tab or another page loses none of it. Every key starts "blank:" and holds the signed-in account's id,
// so another account on this browser is never shown it, and signing out removes it all (blankKeys). Storage may be off
// (private browsing): then nothing is kept and nothing fails.

export const store = {
  get(key: string) { try { return localStorage.getItem(key) } catch { return null } },
  set(key: string, value: string) { try { localStorage.setItem(key, value) } catch { /* off, or full */ } },
  remove(key: string) { try { localStorage.removeItem(key) } catch { /* off */ } },
  keys(): string[] { try { return Object.keys(localStorage) } catch { return [] } },
}

// ---------- a note being written ----------

/** Where the note being written in New topic is kept: a new one of the subject's, or the edit of the note `sourceId`. */
export const noteKey = (account: string, subjectId: number, sourceId: number | null) => `blank:note:${account}:${subjectId}:${sourceId ?? 'new'}`

export type NoteDraft = { title: string; text: string }

/** A note as it is kept: `of` is when the note being edited was last saved, null for a new one. */
export const keptNote = (draft: NoteDraft, of: number | null) => JSON.stringify({ ...draft, of })

/** The note kept as `raw`, or null when there is none, it is empty, or the note it edits has been saved since. */
export function readNote(raw: string | null, of: number | null): NoteDraft | null {
  let v: unknown
  try { v = JSON.parse(raw ?? '') } catch { return null }
  if (!v || typeof v !== 'object') return null
  const { title, text, of: was } = v as Record<string, unknown>
  if (typeof title !== 'string' || typeof text !== 'string' || was !== of) return null
  return title.trim() || text.trim() ? { title, text } : null
}
