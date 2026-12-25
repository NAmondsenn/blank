// The star life cycle. Every topic is a star. A sitting counts when it has at least one full round: it sets the star's
// life to its best full round, and it stretches S, how many days a full star lasts, by how well its first full round
// (the cold one) went and how long it had been since the last counting sitting. Only a round written from memory says
// what lasted: after reading the material, or another round, first, S never grows, however good the score. Between
// sittings life falls in a straight line; at 0 the star goes supernova, then fades as a remnant. Hint and missed rounds
// never count.
export const DAY = 86_400_000
export const STAGES = ['new', 'shining', 'cooling', 'giant', 'dying', 'nova', 'remnant']
export const TROUBLE = new Set(['giant', 'dying', 'nova', 'remnant'])
export const LIVING = new Set(['shining', 'cooling', 'giant', 'dying'])

const FIRST_S = 8
const MIN_S = 5
const MAX_S = 180
const NOVA_DAYS = 2
const FADE_DAYS = 21

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const growthFor = cold => (cold >= 0.85 ? 2.2 : cold >= 0.6 ? 1.5 : cold >= 0.4 ? 1.1 : 0.75)
const counts = s => s.ended != null && s.cold != null && s.best != null

// One sitting as the model reads it, from its rounds in order. cold is the first full round, and memory whether it was
// written from memory: the sitting's first round of all, with nothing read before it. best is the best full round,
// got and total that best round's marks. A sitting left open (never finished) counts from its last round.
export function sittingScore(sitting, rounds) {
  const ended = sitting.ended ?? (rounds.length ? rounds[rounds.length - 1].created : null)
  const full = rounds.filter(r => r.kind === 'full' && r.total > 0)
  if (!full.length) return { ended, cold: null, memory: false, best: null, got: null, total: null }
  let top = full[0]
  for (const r of full) if (r.got / r.total > top.got / top.total) top = r
  const memory = full[0] === rounds[0] && !full[0].looked
  return { ended, cold: full[0].got / full[0].total, memory, best: top.got / top.total, got: top.got, total: top.total }
}

const NOT_LIT = { stage: 'new', life: 0, lifeDays: null, daysLeft: null, novaAt: null, fade: 0, lastTested: null, lastScore: null, brightFor: null }

// The star at `now` from its sittings ({ ended, cold, memory, best, got, total }, any order). Sittings without a full
// round, and any that ended after `now`, are ignored, so this gives the state at any moment.
export function starState(sittings, now) {
  const counting = sittings.filter(s => counts(s) && s.ended <= now).sort((a, b) => a.ended - b.ended)
  if (!counting.length) return { ...NOT_LIT }
  let S = FIRST_S
  for (let i = 1; i < counting.length; i++) {
    const growth = Math.min(growthFor(counting[i].cold), counting[i].memory ? Infinity : 1)
    const gapDays = (counting[i].ended - counting[i - 1].ended) / DAY
    const g = growth >= 1 ? 1 + (growth - 1) * Math.min(1, gapDays / (S / 2)) : growth
    S = clamp(S * g, MIN_S, MAX_S)
  }
  const last = counting[counting.length - 1]
  const life = last.best - (now - last.ended) / DAY / S
  const known = { lifeDays: S, lastTested: last.ended, lastScore: { got: last.got, total: last.total } }
  if (life > 0) {
    // A band's lower edge belongs to the band below: life only falls, so a score exactly on an edge (1 of 4 is 25%) would
    // otherwise show one stage at Done and the next a moment later.
    const stage = life > 0.75 ? 'shining' : life > 0.5 ? 'cooling' : life > 0.25 ? 'giant' : 'dying'
    return { stage, life, ...known, daysLeft: Math.round(life * S), novaAt: null, fade: 0, brightFor: Math.max(0, (life - 0.5) * S) }
  }
  const novaAt = Math.round(last.ended + last.best * S * DAY)
  const since = now - novaAt
  return {
    stage: since < NOVA_DAYS * DAY ? 'nova' : 'remnant', life: 0, ...known, daysLeft: null, novaAt,
    fade: clamp((since - NOVA_DAYS * DAY) / (FADE_DAYS * DAY), 0, 1), brightFor: null,
  }
}

// The star as it was at any moment (the same as starState, by the name the before-and-after code reads best with).
export const replay = starState

// A sitting heals its star when the star was in trouble just before and is shining or cooling just after.
export function heals(before, after) {
  return TROUBLE.has(before.stage) && (after.stage === 'shining' || after.stage === 'cooling')
}

// What one of a topic's sittings did to its star, at the moment it ended.
export function sittingEffect(sittings, sitting) {
  const others = sittings.filter(s => s !== sitting)
  const before = replay(others, sitting.ended)
  const after = replay([...others, sitting], sitting.ended)
  return { before, after, healed: heals(before, after), firstLight: before.stage === 'new' && after.stage !== 'new' }
}

// Life over the last `days` days for the topic page's chart: a point a day, and at each counting sitting two points at
// the same moment, the life just before it and just after, so the line jumps there.
export function lifeLine(sittings, now, days = 60) {
  const from = now - days * DAY
  const jumps = sittings.filter(s => counts(s) && s.ended > from && s.ended <= now)
  const at = new Set(jumps.map(s => s.ended))
  const line = []
  for (let i = days; i >= 0; i--) {
    const t = now - i * DAY
    if (!at.has(t)) line.push({ at: t, life: replay(sittings, t).life })
  }
  for (const s of jumps) {
    const { before, after } = sittingEffect(sittings, s)
    line.push({ at: s.ended, life: before.life }, { at: s.ended, life: after.life })
  }
  return line.sort((a, b) => a.at - b.at) // stable: each jump keeps its before ahead of its after
}

// The stars that aren't bright, in the order to see to them: dying (soonest gone first), fresh supernovas (newest first),
// red giants (soonest first), remnants (newest first), then the ones not lit (first made first). items: [{ id, star, ... }]
const ORDER = { dying: 0, nova: 1, giant: 2, remnant: 3, new: 4 }
export function toDo(items) {
  const key = ({ id, star }) => (star.stage === 'new' ? id : star.stage === 'nova' || star.stage === 'remnant' ? -star.novaAt : star.life * star.lifeDays)
  return items.filter(i => i.star.stage in ORDER).sort((a, b) => ORDER[a.star.stage] - ORDER[b.star.stage] || key(a) - key(b))
}

/** Those of them that need attention, most urgent first: dying, a fresh supernova or a red giant. */
export const mostUrgent = items => toDo(items).filter(i => ORDER[i.star.stage] <= ORDER.giant)
