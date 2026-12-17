// The new star's kinds of source, and what each step hands the next: a draft of the star (its name, source, selection and
// points, and what the step's summary says). Moved from NewTopic.tsx.
import { BookOpen, KeyRound, LayoutList, Presentation } from 'lucide-react'
import type { Point, Source } from '../../lib/types'

export type Kind = 'note' | 'pdf' | 'template' | 'keyfacts'
export type Draft = { name: string; sourceId: number | null; selection: unknown; points: Point[]; from: string }
export type Pick = (d: Draft) => void
export type PdfSource = Extract<Source, { kind: 'pdf' }>
export type NoteSource = Extract<Source, { kind: 'note' }>
export type TemplateSource = Extract<Source, { kind: 'template' }>

export const KINDS: { kind: Kind; title: string; line: string; icon: typeof BookOpen }[] = [
  { kind: 'note', title: 'A note', line: 'The whole note, or the sections you pick.', icon: BookOpen },
  { kind: 'pdf', title: 'Lecture slides', line: 'Upload a PDF and pick the slides.', icon: Presentation },
  { kind: 'template', title: 'A template', line: 'Your own prompts and answers.', icon: LayoutList },
  { kind: 'keyfacts', title: 'Key facts', line: 'Every fact you marked in this subject.', icon: KeyRound },
]
export const kindTitle = (kind: Kind) => KINDS.find(k => k.kind === kind)!.title
