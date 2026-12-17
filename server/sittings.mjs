// Sittings left open (ruling R23). The page's clock counts from start to stop and never stops itself (the design's
// "Time"), so a sitting goes on until it is finished. Every activity the page sends keeps its clock (elapsed, in seconds)
// and when someone was last at the sitting (active_at; its start and each round saved count too). A topic opened again
// within 12 hours of that carries on with its rounds so far and that clock (openSitting), and Tonight names the sitting
// to carry on (latestOpenSitting). After 12 hours with no activity at all, the hourly sweep finishes a sitting at its last
// activity with the clock kept then, as "I'd stopped" would, and stops Tidal's timer if the sitting has it (tidal-sync's
// end, as a finish from the page does). The same sweep tries again each stop of Tidal's timer that failed (at a finish
// or as a star was deleted), for a day. Every function reads and writes the given account's rows only, apart from the
// sweep, which goes over every account's and writes each sitting under its own account.
import { repeat } from './repeat.mjs'
import { OWED_FOR_MS } from './tidal-sync.mjs'

export const IDLE_MS = 12 * 60 * 60 * 1000
/** The most a sitting's clock may say, as at the finish. */
export const MAX_SECONDS = 12 * 3600
const FIRST_AFTER_MS = 60_000
const EVERY_MS = 60 * 60 * 1000

// When someone was last at sitting `s`: the last activity kept, or its start on a row from before activity was kept,
// or its last round if that is later.
const LAST_ACTIVE = `max(coalesce(s.active_at, s.started), coalesce((select max(r.created) from rounds r where r.sitting_id = s.id), 0))`

/** How a sitting that goes on stands in Tidal, as the API says it (an old row with no word is off). */
const tidalWord = tidal => (tidal === 'pending' || tidal === 'counting' ? tidal : 'off')

/**
 * Someone is at sitting `sittingId` of the account at `at`: kept as its last activity, with the page's clock (`elapsed`)
 * and go until target when given (undefined leaves each as it is; a null target is go until off). `leaving`: the page
 * says it is left inside the app (it unmounts: Back, a link, any other page), kept as left_at; any other activity clears
 * that. `opened`: the page has just opened the sitting ("Carry on"), as its pings say until one is answered. A sitting
 * that has finished keeps what it had. Returns { open, back }: whether the sitting was open, and whether this is a page
 * opening it again after a leave (another page's ping, the sitting open on two, is not).
 */
export function keepActivity(db, accountId, sittingId, at, { elapsed, target, leaving = false, opened = false } = {}) {
  return db.tx(() => {
    const was = db.get('select left_at from sittings where id = ? and account_id = ? and ended is null', sittingId, accountId)
    if (!was) return { open: false, back: false }
    db.run('update sittings set active_at = ?, left_at = ? where id = ? and account_id = ?', at, leaving ? at : null, sittingId, accountId)
    if (elapsed !== undefined) db.run('update sittings set elapsed = ? where id = ? and account_id = ?', elapsed, sittingId, accountId)
    if (target !== undefined) db.run('update sittings set target = ? where id = ? and account_id = ?', target, sittingId, accountId)
    return { open: true, back: was.left_at !== null && !leaving && opened }
  })
}

/**
 * The topic's open sitting to carry on at `now` (type OpenSitting): the one someone was at last, if that was within 12
 * hours, with its rounds so far and each round's marks (the attempts stay on the server). null when there is none.
 */
export function openSitting(db, accountId, topicId, now) {
  const s = db.get(`select s.id, s.started, s.target, s.elapsed, s.tidal, ${LAST_ACTIVE} as last from sittings s
    where s.account_id = ? and s.topic_id = ? and s.ended is null and ${LAST_ACTIVE} > ? order by last desc, s.id desc limit 1`,
  accountId, topicId, now - IDLE_MS)
  if (!s) return null
  const rounds = db.all('select n, kind, mode, got, total, results from rounds where sitting_id = ? order by n', s.id)
  return {
    id: s.id, started: s.started, target: s.target, elapsed: s.elapsed, tidal: tidalWord(s.tidal),
    rounds: rounds.map(r => ({ n: r.n, kind: r.kind, mode: r.mode, got: r.got, total: r.total, results: JSON.parse(r.results) })),
  }
}

/** The account's sitting to carry on, for Tonight: the open one someone was at last within 12 hours, on a star in the sky. */
export function latestOpenSitting(db, accountId, now) {
  const s = db.get(`select s.topic_id, t.name, ${LAST_ACTIVE} as last from sittings s
    join topics t on t.id = s.topic_id and t.account_id = s.account_id
    join subjects j on j.id = t.subject_id and j.account_id = t.account_id
    where s.account_id = ? and s.ended is null and ${LAST_ACTIVE} > ? order by last desc, s.id desc limit 1`, accountId, now - IDLE_MS)
  return s ? { topicId: s.topic_id, name: s.name } : null
}

/**
 * First, the stops owed: a stop of Tidal's timer that failed (Tidal down or slow) at a finish or as a star was deleted is
 * kept by account and subject (tidal-sync.mjs), and tried again here (`timer.retryOwed`, the guarded stop, or the timer
 * handed to a sitting on the subject heard from since) for a day after it became owed; after that it is given up. Then it
 * finishes every sitting with no activity for 12 hours at `now`, oldest first: ended at its last activity, its time the
 * clock kept then (at most 12 hours), and, through `timer.end`, counted or not in Tidal by what Tidal said last, with
 * Tidal's timer stopped if it is still Blank's own and the sitting has it (a sitting is finished even if Tidal can't be
 * told; the stop is then owed). One that has had activity since the sweep read it stays open. Returns the sittings it
 * finished.
 *
 * @param {{ db: object, timer: { end: Function, retryOwed: Function }, now?: number }} options
 */
export async function sweepIdleSittings({ db, timer, now = Date.now() }) {
  const owed = db.all('select account_id, subject from owed_stops where since > ? order by since, account_id, subject', now - OWED_FOR_MS)
  for (const o of owed) {
    try {
      await timer.retryOwed(o.account_id, o.subject)
    } catch (err) {
      console.error(`Tidal's timer could not be stopped for a finished sitting (${err?.code ?? err?.message}); the next sweep tries again.`)
    }
  }
  db.run('delete from owed_stops where since <= ?', now - OWED_FOR_MS)

  const idle = db.all(`select s.id, s.account_id, s.started, s.elapsed, ${LAST_ACTIVE} as last from sittings s
    where s.ended is null and ${LAST_ACTIVE} <= ? order by last, s.id`, now - IDLE_MS)
  const finished = []
  for (const s of idle) {
    let first
    try {
      // As a finish from the page: only the first one stands, whichever comes first. Someone back at the sitting since it
      // was read (a ping landing while Tidal was asked about another) keeps it open, and a sitting deleted meanwhile
      // (its number perhaps given to a new one) is left alone.
      first = db.run(`update sittings set ended = ?, seconds = ? where id = ? and account_id = ? and started = ? and ended is null
        and (select ${LAST_ACTIVE} from sittings s where s.id = sittings.id) <= ?`,
      s.last, Math.min(Math.max(0, s.elapsed), MAX_SECONDS), s.id, s.account_id, s.started, now - IDLE_MS).changes > 0
    } catch (err) {
      console.error(`A sitting left open could not be finished (${err?.code ?? err?.message}); the next sweep tries again.`)
      continue
    }
    if (!first) continue
    finished.push(s.id)
    try {
      await timer.end(s.id, s.account_id, true)
    } catch (err) {
      console.error(`A sitting left open was finished, but Tidal's timer could not be stopped (${err?.code ?? err?.message}).`)
    }
  }
  if (finished.length) console.log(`Finished ${finished.length} sitting${finished.length === 1 ? '' : 's'} left with no activity for 12 hours.`)
  return finished
}

/** Sweeps the sittings left open a minute after the start and then every hour. `firstMs` and `everyMs` are for the tests. */
export function startIdleSweep({ db, timer, firstMs = FIRST_AFTER_MS, everyMs = EVERY_MS }) {
  return repeat(() => sweepIdleSittings({ db, timer }), firstMs, everyMs, 'A sweep of open sittings')
}
