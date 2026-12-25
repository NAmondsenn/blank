// What the server sends, as the page reads it. The payloads of the Stars plan are the contract; README.md has the routes.

export type Stage = 'new' | 'shining' | 'cooling' | 'giant' | 'dying' | 'nova' | 'remnant'

/** A topic's star at the moment the server answered (server/stars.mjs). Days are whole for daysLeft, fractions elsewhere. */
export type StarState = {
  stage: Stage
  life: number
  lifeDays: number | null
  daysLeft: number | null
  novaAt: number | null
  fade: number
  lastTested: number | null
  lastScore: { got: number; total: number } | null
  brightFor: number | null
}

/** An exam or a piece of coursework from Tidal. subjectId is null when it is on no subject Blank knows. */
export type Exam = {
  id: number
  subjectId: number | null
  kind: 'exam' | 'coursework'
  name: string
  at: number
  location: string
  notes: string
  durationMin: number | null
}

/** A subject from Tidal: the module code and the rest of its name (split by the server), its colour, its next exam (the day
 * as YYYY-MM-DD, and its time) and its region of the sky. gone: deleted in Tidal; its stars stay. */
export type Subject = {
  id: number
  code: string
  name: string
  colour: string
  examDate: string | null
  examAt: number | null
  gone: boolean
  sky: { cx: number; cy: number; r: number }
}

/** A topic as a star in the sky, at its place there. rounds counts every round of every kind. */
export type SkyStar = { id: number; subjectId: number; name: string; x: number; y: number; star: StarState; pointCount: number; rounds: number }

/** An exam near enough to put its subject's stars first: the subject's code, and how many days away it is (0 today). */
export type ExamSoon = { code: string; days: number }

/** GET /api/sky */
export type SkyData = { subjects: Subject[]; stars: SkyStar[] }

/** GET /api/home */
export type HomeData = SkyData & {
  today: string
  nextExam: (Exam & { days: number }) | null
  bright: { bright: number; total: number; trouble: number; lost: number; notLit: number; first: { id: number; name: string; daysLeft: number } | null }
  /** inTidal: whether Tidal counted this week's finished sittings, all, some or none of them; null for a sample, which is
   * never linked to Tidal. */
  week: { seconds: number; sittings: number; subjects: number; longest: { seconds: number; at: number } | null; inTidal: 'all' | 'some' | 'none' | null }
  healed: {
    count: number
    names: string[]
    last: { name: string; at: number; got: number; total: number } | null
    biggest: { name: string; from: Stage; to: Stage } | null
  }
  novaUnseen: number[]
  /** The sitting to carry on: the open one someone was at last, within 12 hours. */
  open: { topicId: number; name: string } | null
}

/** GET /api/me, never cached. A sample account's id is `sample-<number>`. */
export type Me = {
  account: { id: string; username: string; displayName: string; status: 'pending' | 'approved' | 'declined'; role: 'admin' | 'user' } | null
  tidalUrl: string
  preview: boolean
}

/** GET /api/preview, for visitors: a made-up sky as the map draws it (the sample's, never any account's) and its
 * numbers for this week. */
export type PreviewData = SkyData & {
  counts: Record<Stage, number>
  healedThisWeek: number
  minutesThisWeek: number
  sittingsThisWeek: number
}

export type Point = {
  id: string
  text: string
  heading: string
  kind: 'text' | 'whole'
  slide?: number
  image?: string
}

export type SourceKind = 'note' | 'pdf' | 'keyfacts'

export type TopicSummary = {
  id: number
  subjectId: number
  sourceId: number | null
  sourceKind: SourceKind
  name: string
  selection: unknown
  pointCount: number
  updated: number
  /** When its last round of any kind was, or null. */
  lastTested: number | null
}

export type RoundSummary = { n: number; kind: RoundKind; mode: Mode; got: number; total: number }

export type Sitting = {
  id: number
  started: number
  seconds: number
  target: number | null
  /** Its first full round's score, and whether that was from memory (the first round of all, with nothing read before it). */
  cold: number | null
  memory: boolean
  best: number | null
  rounds: RoundSummary[]
}

export type TopicFull = TopicSummary & {
  points: Point[]
  mostMissed: { point: Point; missed: number; seen: number }[]
  sittings: Sitting[]
}

/** GET /api/topics/:id: the topic, its star now and its life over the last 60 days (a point a day, and two at each
 * sitting that counted, so the line jumps there). */
export type TopicData = {
  topic: TopicFull
  subject: Subject
  source: Source | null
  keyFacts: KeyFact[] | null
  star: StarState
  life: { at: number; life: number }[]
  /** The topic's sitting still open, to carry on, or null. */
  open: OpenSitting | null
}

/** How a sitting stands in Tidal's timer. */
export type TidalTimer = 'pending' | 'counting' | 'off'

/** POST /api/sittings: the topic and its go until target, 1 to 100, or 0 or left out for none (anything else is a 400
 * and starts nothing); the same rule as an activity's. */
export type StartBody = { topicId: number; target?: number }
export type SittingStart = { id: number; tidal: TidalTimer }

/** POST /api/sittings/:id/activity, with the page's clock in whole seconds and its go until target (1 to 100, or 0 for
 * none). Each may be left out; anything else is a 400. A round saved carries the clock too (`seconds`). */
/** `leaving`: the sitting page is left inside the app (it unmounts), never sent as it is hidden or closed. `opened`: the
 * page has just opened the sitting, on its pings until one is answered. */
export type ActivityBody = { seconds?: number; target?: number; leaving?: boolean; opened?: boolean }
export type SittingActivity = { ok: true; tidal: TidalTimer }

/** A round as the page keeps it: its marks by point (which say which points it was on). */
export type RoundDone = RoundSummary & { results: Record<string, Mark> }

/** A sitting still open on a topic: someone was at it within the last 12 hours. Its rounds so far, and the
 * page's clock (elapsed, in seconds) and go until target as its last activity said. */
export type OpenSitting = { id: number; started: number; target: number | null; elapsed: number; tidal: TidalTimer; rounds: RoundDone[] }

/** A round of a past sitting: its marks, what was written in it (null when the sitting has more writing than one reply
 * holds) and the name of the photo of the page. */
export type RoundBack = RoundDone & { attempt: string | null; photo: string | null }
/** GET /api/sittings/:id: a past sitting to look back at, with the topic's points as they are now. */
export type LookBackData = {
  sitting: Omit<Sitting, 'rounds'> & { rounds: RoundBack[] }
  topic: { id: number; name: string; points: Point[] }
  subject: Subject
}

/** POST /api/sittings/:id/end: the page's clock at the finish, in whole seconds, checked as an activity's (a bad or
 * missing one is a 400 and finishes nothing). */
export type EndBody = { seconds: number }
/** What POST /api/sittings/:id/end answers. */
export type SittingEnd = {
  before: StarState
  after: StarState
  healed: boolean
  firstLight: boolean
  seconds: number
  rounds: RoundSummary[]
  /** What to do next, and the exam that puts it first if one does. */
  next: SkyStar | null
  nextExam: ExamSoon | null
  tidal: 'counted' | 'off'
}

export type Block =
  | { type: 'heading'; level: number; text: string; keyFact?: boolean }
  | { type: 'para'; text: string; keyFact?: boolean }
  | { type: 'bullet'; text: string; depth: number; keyFact?: boolean }
  | { type: 'image'; src: string; caption?: string; keyFact?: boolean }

export type Slide = { title: string; lines: string[]; whole: boolean; picture: boolean }

/** Where a note copied from Notes came from: its id there, and when Notes last changed it (as Notes says it). */
export type NoteOrigin = { app: 'notes'; id: string; updatedAt: number | string | null }

/** origin: 'notes' for a note copied from Notes (refreshed from Notes, never edited in Blank). */
export type Source =
  | { id: number; subjectId: number; kind: 'note'; title: string; updated: number; origin?: 'notes'; content: { blocks: Block[]; origin?: NoteOrigin } }
  | { id: number; subjectId: number; kind: 'pdf'; title: string; updated: number; content: { file: string; slides: Slide[] } }

export type SourceListItem = {
  id: number; subjectId: number; kind: 'note' | 'pdf'; title: string; updated: number; meta: Record<string, number>; origin?: 'notes'
}

/** A topic's name in GET /api/sources, for New topic to tell which headings are topics already. */
export type SubjectTopic = { subjectId: number; name: string }

/** GET /api/notes: a note in Notes, newest first. subjectId: the subject Tidal links its notebook to, or null. */
export type NotesListItem = {
  id: string
  title: string
  notebook: string
  updatedAt: number | string | null
  headings: { level: number; text: string }[]
  subjectId: number | null
}

/** GET /api/notes/:id: a note in Notes, its blocks as Blank keeps them. */
export type NotesNote = { id: string; title: string; updatedAt: number | string | null; blocks: Block[]; subjectId: number | null }

export type KeyFact = { key: string; text: string; image: string | null; note: string; heading: string }

export type RoundKind = 'full' | 'missed' | 'hints'
export type Mode = 'typed' | 'paper'
export type Mark = 0 | 0.5 | 1
