export type Subject = { id: number; code: string; name: string; colour: string; examDate: string | null }

export type Point = {
  id: string
  text: string
  heading: string
  kind: 'text' | 'whole'
  slide?: number
  image?: string
}

export type Stats = {
  latest: number | null
  best: number | null
  lastTested: number | null
  daysSince: number | null
  history: { at: number; cold: number; best: number }[]
}

export type SourceKind = 'note' | 'pdf' | 'template' | 'keyfacts'

export type TopicSummary = {
  id: number
  subjectId: number
  sourceId: number | null
  sourceKind: SourceKind
  name: string
  selection: unknown
  pointCount: number
  updated: number
  stats: Stats
}

export type RoundSummary = { n: number; kind: RoundKind; mode: Mode; got: number; total: number }

export type Sitting = {
  id: number
  started: number
  seconds: number
  target: number | null
  cold: number | null
  best: number | null
  rounds: RoundSummary[]
}

export type TopicFull = TopicSummary & {
  points: Point[]
  mostMissed: { point: Point; missed: number; seen: number }[]
  sittings: Sitting[]
}

export type Block =
  | { type: 'heading'; level: number; text: string; keyFact?: boolean }
  | { type: 'para'; text: string; keyFact?: boolean }
  | { type: 'bullet'; text: string; depth: number; keyFact?: boolean }
  | { type: 'image'; src: string; caption?: string; keyFact?: boolean }

export type Slide = { title: string; lines: string[]; whole: boolean; picture: boolean }

export type Source =
  | { id: number; subjectId: number; kind: 'note'; title: string; updated: number; content: { blocks: Block[] } }
  | { id: number; subjectId: number; kind: 'template'; title: string; updated: number; content: { prompts: { prompt: string; answer: string }[] } }
  | { id: number; subjectId: number; kind: 'pdf'; title: string; updated: number; content: { file: string; slides: Slide[] } }

export type SourceListItem = { id: number; subjectId: number; kind: 'note' | 'pdf' | 'template'; title: string; updated: number; meta: Record<string, number> }

export type KeyFact = { key: string; text: string; image: string | null; note: string; heading: string }

export type Suggestion = { kind: 'exam' | 'weak' | 'stale' | 'new'; topicId: number; subjectId: number; title: string; detail?: string }

export type RoundKind = 'full' | 'missed' | 'hints'
export type Mode = 'typed' | 'paper'
export type Mark = 0 | 0.5 | 1
