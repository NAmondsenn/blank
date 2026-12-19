// Tonight's words: the four figures (his note 4: a label, the big text, then a title, a time and the details), how
// time and days are said, the order a constellation's list goes in and what its rows say, and the supernova moment's
// sentence. Pure, so test/tonight.test.mjs runs this file in Node with type stripping (only erasable syntax here, and
// the import keeps its .ts so Node can follow it).
import type { HomeData, Stage, StarState } from './types'
import { aboutDays, agoText, nextStar, needYou, stageLabel } from './sky.ts'

const MINUTE = 60

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

// ---------- time and days ----------

/** Time as a figure's big text says it: "2h 10m", "2h", "48m"; some but less than a minute, "Under 1m". */
export function durationText(seconds: number): string {
  const minutes = Math.round(seconds / MINUTE)
  if (minutes < 1) return 'Under 1m'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (!h) return `${m}m`
  return m ? `${h}h ${m}m` : `${h}h`
}

/** Time as a sentence says it: "48 min", "1h 15m", "1h", "under a minute". */
export function minutesText(seconds: number): string {
  const minutes = Math.round(seconds / MINUTE)
  if (minutes < 1) return 'under a minute'
  return minutes < 60 ? `${minutes} min` : durationText(seconds)
}

const dayStart = (at: number) => {
  const d = new Date(at)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** A day of this week in words, by the calendar in local time: "today", "yesterday", else its name, "Sunday". */
export function dayWord(at: number, now: number): string {
  const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  return new Date(at).toLocaleDateString('en-GB', { weekday: 'long' })
}

const clock = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`

/** When an exam is: "Thursday 14 January, 9:30 to 11:30"; without a length, "Thursday 14 January, 9:30". */
export function examWhenText(at: number, durationMin: number | null): string {
  const d = new Date(at)
  const day = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
  if (!durationMin) return `${day}, ${clock(d)}`
  return `${day}, ${clock(d)} to ${clock(new Date(at + durationMin * MINUTE * 1000))}`
}

/** How far off an exam is, as the figure's big text: "Today", "Tomorrow", "30 days". */
export function examDaysText(days: number): string {
  if (days <= 0) return 'Today'
  return days === 1 ? 'Tomorrow' : `${days} days`
}

/** Names as a sentence lists them: "Heaps and Hashing", "Heaps, Hashing and Greedy algorithms"; past `max` of them,
 * "Heaps, Hashing, Greedy algorithms and 2 more". */
export function listText(names: readonly string[], max = 3): string {
  if (names.length > max) return `${names.slice(0, max).join(', ')} and ${names.length - max} more`
  if (names.length < 2) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

// ---------- the figures ----------

/** What a figure says. empty: there is nothing to count yet, so its big text is quiet words of its own and the rest
 * says what to do. */
export type FigureText = { label: string; value: string; title: string; time: string; detail: string; empty: boolean }

const ends = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)

/** The next exam: how far off, then its name, when it is, and where with its notes ("Add them in Tidal" with none). */
export function examFigure(exam: HomeData['nextExam']): FigureText {
  const label = 'Next exam:' // with the colon, as his note 4 has it (pages M8)
  if (!exam) return { label, value: 'None yet', title: 'No exams in Tidal yet', time: '', detail: 'Add them in Tidal and they show here.', empty: true }
  const place = exam.location.trim()
  const notes = exam.notes.trim()
  return {
    label,
    value: examDaysText(exam.days),
    title: exam.name,
    time: examWhenText(exam.at, exam.durationMin),
    detail: place && notes ? `${ends(place)} ${notes}` : place || notes,
    empty: false,
  }
}

/** When the star that goes first goes supernova: "today", "tomorrow", "in 2 days", "in about 6 weeks". */
function goesText(daysLeft: number): string {
  if (daysLeft <= 0) return 'today'
  if (daysLeft === 1) return 'tomorrow'
  return daysLeft < 14 ? `in ${daysLeft} days` : `in ${aboutDays(daysLeft)}`
}

/** How the sky stands: bright of all, how many in trouble, dying and lost, and the star that goes first. `dying` is how
 * many are dying (the payload counts them in with the red giants as in trouble). Nothing bright is said in words. The
 * worst news leads (in trouble, else lost) and nothing is said about what there is none of: one lost topic reads
 * "None", "1 star lost", not "None of 1", "None in trouble", "None dying, 1 lost" (his note, 19 Dec). With no subjects
 * there is nothing to make a topic in yet (ruling R17), so an empty sky points to Tidal. */
export function brightFigure(bright: HomeData['bright'], dying: number, hasSubjects = true): FigureText {
  const label = 'Still bright'
  const { total, trouble, lost, notLit, first } = bright
  if (!total) {
    const detail = hasSubjects ? 'Make a topic and test it once to light it.' : 'Add a subject in Tidal first.'
    return { label, value: 'Empty sky', title: 'No stars yet', time: '', detail, empty: true }
  }
  if (notLit === total) return { label, value: 'None lit yet', title: `${many(notLit, 'star', 'stars')} in your sky`, time: '', detail: 'Test one to light it.', empty: true }
  let title = 'None in trouble'
  const time: string[] = []
  if (trouble) {
    title = `${many(trouble, 'star', 'stars')} in trouble`
    if (dying) time.push(`${dying} dying`)
    if (lost) time.push(`${lost} lost`)
  } else if (lost) title = `${many(lost, 'star', 'stars')} lost`
  let detail = lost === 1 ? 'Reignite it to bring it back.' : 'Reignite one to bring it back.'
  if (first) detail = `${first.name} goes first, ${goesText(first.daysLeft)}`
  else if (notLit) detail = `${many(notLit, 'star', 'stars')} not lit yet`
  return {
    label,
    value: bright.bright ? `${bright.bright} of ${total}` : 'None',
    title,
    time: cap(time.join(', ')),
    detail,
    empty: false,
  }
}

const IN_TIDAL: Record<NonNullable<HomeData['week']['inTidal']>, string> = { all: 'Counted in Tidal', some: 'Partly counted in Tidal', none: 'Not counted in Tidal' }

/** This week's revising: the time, whether Tidal counted it (ruling R22), the sittings across subjects, and the longest
 * sitting. A sample is never linked to Tidal (inTidal null), so its figure says nothing about Tidal: the sittings move up
 * into the title and the longest into the time. */
export function weekFigure(week: HomeData['week'], now: number): FigureText {
  const label = 'Revising this week'
  if (!week.sittings) return { label, value: 'No time yet', title: 'No sittings this week', time: '', detail: 'Test a star and the time shows here.', empty: true }
  let time = many(week.sittings, 'sitting', 'sittings')
  if (week.sittings > 1) time += week.subjects > 1 ? ` across ${week.subjects} subjects` : ' in 1 subject'
  const longest = week.longest
  let detail = ''
  if (longest) {
    const when = dayWord(longest.at, now)
    detail = week.sittings > 1 ? `Longest ${minutesText(longest.seconds)}, ${when}` : `${minutesText(longest.seconds)}, ${when}`
  }
  if (week.inTidal === null) return { label, value: durationText(week.seconds), title: time, time: detail, detail: '', empty: false }
  return { label, value: durationText(week.seconds), title: IN_TIDAL[week.inTidal], time, detail, empty: false }
}

const stageWords = (stage: Stage) => stageLabel(stage).toLowerCase()

/** The stars healed this week: how many, their names, the last one healed and the biggest change. */
export function healedFigure(healed: HomeData['healed'], now: number): FigureText {
  const label = 'Healed this week'
  if (!healed.count) return { label, value: 'Nothing yet', title: 'No stars healed this week', time: '', detail: 'Test a red giant or a dying star to heal it.', empty: true }
  const last = healed.last
  let time = ''
  if (last) {
    const when = `healed ${dayWord(last.at, now)}, ${last.got} of ${last.total}`
    time = healed.count > 1 ? `Last ${when}` : cap(when)
  }
  const big = healed.biggest
  return {
    label,
    value: String(healed.count),
    title: listText(healed.names),
    time,
    detail: big ? `${big.name} went from ${stageWords(big.from)} to ${stageWords(big.to)}` : '',
    empty: false,
  }
}

// ---------- the lists ----------

const LIST_RANK: Record<Stage, number> = { dying: 0, nova: 1, giant: 2, remnant: 3, cooling: 4, shining: 5, new: 6 }
const timeLeft = (s: StarState) => s.life * (s.lifeDays ?? 0)

/** A constellation's stars in the order its list shows them: dying (soonest gone first), supernovas, red giants, remnants
 * (the newest supernova first), cooling, shining (fading first), then the ones not lit (the first made first). The
 * first three are the stars that need him, in needYou's order. */
export function listOrder<T extends { id: number; star: StarState }>(stars: readonly T[]): T[] {
  return [...stars].sort((a, b) => {
    const rank = LIST_RANK[a.star.stage] - LIST_RANK[b.star.stage]
    if (rank) return rank
    const stage = a.star.stage
    if (stage === 'nova' || stage === 'remnant') return (b.star.novaAt ?? 0) - (a.star.novaAt ?? 0)
    if (stage === 'new') return a.id - b.id
    return timeLeft(a.star) - timeLeft(b.star) || a.id - b.id
  })
}

/** How long a star in trouble has left, in its two parts: ['2 days', 'left'], ['1 day', 'left']; on its last day
 * ['Last day']; one that has gone supernova ['Gone']. */
export function leftParts(star: StarState): string[] {
  if (star.stage === 'nova' || star.stage === 'remnant') return ['Gone']
  const days = star.daysLeft ?? 0
  if (days <= 0) return ['Last day']
  return [many(days, 'day', 'days'), 'left']
}

/** The same on one line, as every row on Tonight says it: "2 days left", "Last day", "Gone". */
export const leftText = (star: StarState) => leftParts(star).join(' ')

/** A row's second line on Tonight: its constellation and when it was last tested ("last tested" said on the first row
 * only, as the mockup does), or when it went supernova. */
export function needLine(code: string, star: StarState, now: number, first: boolean): string {
  if (star.stage === 'nova' || star.stage === 'remnant') return `${code}, went supernova ${agoText(star.novaAt ?? now, now)}`
  if (star.lastTested == null) return code
  return `${code}, ${first ? 'last tested ' : ''}${agoText(star.lastTested, now)}`
}

/** The supernova the moment plays: one already open while its star is still a supernova or a remnant, or else the newest
 * unseen one that still is. A star reignited since (in another tab, before a reload) keeps its novaAt, so it is still
 * unseen, but it shines: it never gets the moment, and an open one closes. */
export function momentStar(open: number | null, home: { novaUnseen: readonly number[]; stars: readonly { id: number; star: { stage: Stage } }[] }): number | null {
  const lost = (id: number) => home.stars.some(s => s.id === id && (s.star.stage === 'nova' || s.star.stage === 'remnant'))
  if (open != null) return lost(open) ? open : null
  return home.novaUnseen.find(lost) ?? null
}

/** The supernova moment's words: when it was last tested and how it went, then what happens next. */
export function novaText(star: StarState, now: number): string {
  const next = "What's left of it will fade over the next few weeks unless you reignite it."
  if (star.lastTested == null) return next
  const score = star.lastScore ? ` and got ${star.lastScore.got} of ${star.lastScore.total}` : ''
  return `You last tested it ${agoText(star.lastTested, now)}${score}. ${next}`
}

/** The constellation a phone's hero frames: the one holding the star to do next. null for an empty sky. */
export function urgentSubject(stars: readonly { id: number; subjectId: number; star: StarState }[]): number | null {
  return nextStar(stars)?.subjectId ?? null
}

/** What a constellation's chip says: "2 need you", "1 needs you", "Nothing needs you", "No stars yet". */
export function chipText(stars: readonly { star: StarState }[]): string {
  if (!stars.length) return 'No stars yet'
  const n = needYou(stars).length
  if (!n) return 'Nothing needs you'
  return n === 1 ? '1 needs you' : `${n} need you`
}

// ---------- cards kept in Blank ----------

/** Cards made in Blank before cards went through Tidal, still kept here and not yet in GetFlashed: what Tonight says. */
export const waitingText = (n: number) =>
  `${many(n, 'card', 'cards')} you made in Blank ${n === 1 ? "hasn't" : "haven't"} reached GetFlashed yet.`

/** What a send of the waiting cards says once it went: how many went, and any still left (a subject with no deck). */
export function waitingSentText(sent: number, left: number): string {
  const went = sent ? `${many(sent, 'card', 'cards')} sent to GetFlashed.` : 'No cards were sent.'
  return left ? `${went} ${many(left, 'card is', 'cards are')} still waiting.` : went
}
