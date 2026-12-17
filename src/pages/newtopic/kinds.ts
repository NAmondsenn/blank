// The new topic's kinds of source, and what each step hands the next: a draft of the topic (its name, source, selection
// and points, and what the step's summary says). Moved from NewTopic.tsx. His notes come first: one he writes here or
// one he wrote (his look, 17 December: templates went, since writing a note does their job in plainer words).
import { KeyRound, NotebookPen, Presentation } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { Point, Source } from '../../lib/types'

export type Kind = 'note' | 'pdf' | 'keyfacts'
export type Draft = { name: string; sourceId: number | null; selection: unknown; points: Point[]; from: string }
export type Pick = (d: Draft) => void
export type PdfSource = Extract<Source, { kind: 'pdf' }>
export type NoteSource = Extract<Source, { kind: 'note' }>

export const KINDS: { kind: Kind; title: string; line: string; icon: LucideIcon }[] = [
  { kind: 'note', title: 'Your notes', line: 'Write a note here, or pick one you wrote.', icon: NotebookPen },
  { kind: 'pdf', title: 'Lecture slides', line: 'Upload a PDF and pick the slides.', icon: Presentation },
  { kind: 'keyfacts', title: 'Key facts', line: 'Every fact you marked in this subject.', icon: KeyRound },
]
export const kindTitle = (kind: Kind) => KINDS.find(k => k.kind === kind)!.title
