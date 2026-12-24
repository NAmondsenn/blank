// The new topic's kinds of source, and what each step hands the next: a draft of the topic (its name, source, selection
// and points, and what the step's summary says), or of several, one for each heading of a note. The user's notes come
// first, one the user writes here or one the user wrote, then a note from Notes, which only a Tidal account has.
import { KeyRound, NotebookPen, NotebookText, Presentation } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { EachTopic } from '../../lib/topic'
import type { Point, Source } from '../../lib/types'

export type Kind = 'note' | 'notes' | 'pdf' | 'keyfacts'
export type Draft = { name: string; sourceId: number | null; selection: unknown; points: Point[]; from: string }
export type Pick = (d: Draft) => void
/** Several topics from one note, one for each of its headings; `added` is how many were, once they are. */
export type Several = { sourceId: number; from: string; topics: EachTopic[]; added?: number }
export type PickEach = (d: Several) => void
export type PdfSource = Extract<Source, { kind: 'pdf' }>
export type NoteSource = Extract<Source, { kind: 'note' }>

export const KINDS: { kind: Kind; title: string; line: string; icon: LucideIcon }[] = [
  { kind: 'note', title: 'Your notes', line: 'Write a note here, or pick one you wrote.', icon: NotebookPen },
  { kind: 'notes', title: 'From Notes', line: 'Pick a note you wrote in Notes.', icon: NotebookText },
  { kind: 'pdf', title: 'Lecture slides', line: 'Upload a PDF and pick the slides.', icon: Presentation },
  { kind: 'keyfacts', title: 'Key facts', line: "Every fact marked in this subject's notes.", icon: KeyRound },
]
export const kindTitle = (kind: Kind) => KINDS.find(k => k.kind === kind)!.title
/** The kinds offered: a sample account is never linked to Tidal, so it has no notes from Notes. */
export const kindsFor = (sample: boolean) => (sample ? KINDS.filter(k => k.kind !== 'notes') : KINDS)
