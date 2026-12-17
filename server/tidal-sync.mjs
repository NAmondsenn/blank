// Blank's side of an account's study data in Tidal, through the routes Tidal adds for Blank.
//
// Subjects and exams (openStudySync). Blank keeps a read copy of each account's, made from GET /internal/study/blank when
// the account signs in and then at most every five minutes while it uses Blank (30 seconds after a read that failed,
// while nothing from Tidal is stored yet). A page that shows them waits for a read that is due, but never past the
// client's two-second limit: when Tidal is slow or down the stored copy answers. Subjects are matched by Tidal's id: a new
// one takes the sky's lowest free slot, a renamed or recoloured one changes in place, and one Tidal no longer lists is
// marked gone and keeps its stars (sky-data.mjs frees its slot once it has none). A Tidal name that starts with a module
// code is split into the code and the rest here, so the page never splits names. Exams are replaced as a set; one on no
// subject, or on one Blank doesn't have, has none.
//
// The timer (openSittingTimer). Starting a sitting never waits for Tidal: it is 'pending' while Blank, in the background,
// starts Tidal's timer on the topic's subject with the topic's name, unless the timer already runs live there. A sitting
// owns the timer when its own start was answered with Blank's timer on that subject, and then it alone of the account's
// sittings does; a start Tidal never answered at all may have been made, so its sitting owns the timer too, beside any
// other. Tidal's `stop` stops whatever timer runs, so Blank never sends one blind: it reads the timer first and stops it
// only while it is Blank's own on the owning sitting's subject, and otherwise lets it be (the guarded stop, which also
// finds out whether an unanswered start was made). That happens behind a finish (which never waits for Tidal), in the
// sweep of sittings left open, and before a star is deleted. A stop that fails is owed on the account's subject, kept
// apart from the sitting so that a deleted star's is still owed, and the hourly sweep tries it again for a day (as does
// a finish again on the subject). So is the stop of a timer whose start landed, or went unanswered, after its sitting
// had gone with its star, tried at once (settle). A sitting that counted in Tidal without owning the timer (it carried
// on one another sitting started) takes it over at its finish when no other sitting on the subject has been in use
// since it began; the mirror of that, the owner hands the timer to another sitting on the subject in use with it (a
// second device: heard from since the owner began, and no more than two minutes before someone was last at the owner,
// or later) instead of stopping it, and that sitting's finish stops it. A sitting whose page said it was left inside
// the app (Back, a link, any other page; never as it is hidden or closed) is in use for neither until it is heard from
// again; a page opening it again then ("Carry on") settles it again as a new start would, while another page's ping
// (the sitting open on two) does not. So a timer Blank started never runs on after the last sitting on it is done, nor
// stops under one still in use.
// What the sitting says ('counting' or 'off') is what Tidal said last: counting while the timer runs, not paused, on the
// sitting's subject. At most once a minute Blank passes activity on while it counts, and only looks while it is off.
//
// Adding a subject (openStudySync's add, New topic's "Add a subject"). Tidal makes it, or gives back the one of that name
// (its ruling T8), and Notes and GetFlashed get it at their next reconcile; Blank keeps it in its copy at once, split as a
// read splits it. Reads and adds of one account take turns, so a read's answer from before the add can't mark it gone.
//
// What Tidal sends is checked like anything a browser sends: a row that is not right is dropped with a log line (reasons
// only, never a name or an id from Tidal) and the rest are used. Only Tidal saying the grant has ended signs anyone out
// (accounts.endIfRefused). Tidal being down, slow or odd never stops a page or a sitting, and a call that fails keeps
// what Tidal said last. Sample accounts never call Tidal.
import { COLOUR, ensureSky } from './sky-data.mjs'
import { logOnce } from './log.mjs'

export const STUDY_EVERY_MS = 5 * 60_000
// After a read that failed, while the account has no subjects from Tidal yet.
export const STUDY_RETRY_MS = 30_000
export const ACTIVITY_EVERY_MS = 60_000
/** How long a stop that failed is tried again by the hourly sweep from when it became owed; then it is given up. */
export const OWED_FOR_MS = 24 * 60 * 60_000
/**
 * Pages are heard from at most once a minute while someone is at a sitting, so of two sittings in use together either
 * may last have been heard from a minute or so before the other. So at the owner's own stop (its Done, the sweep's finish
 * of it, or its star's delete), another sitting heard from within two minutes before someone was last at the owner counts
 * as in use with it, if it has been heard from since the owner began as well (stopOwned). That moment is the only one
 * with slack: a stop owed and tried again hands the timer only to a sitting heard from since (retryOwed), as one in use at
 * the stop itself was handed it then. A start that lands after its sitting has gone owes the stop from that moment, with
 * now taken as the gone sitting's last activity (settle).
 */
export const IN_USE_SLACK_MS = 2 * 60_000

const TIDAL_ID = /^[A-Za-z0-9_-]{1,100}$/
const KINDS = new Set(['exam', 'coursework'])
const NAME_MAX = 200
const LOCATION_MAX = 200
const NOTES_MAX = 2000
const DURATION_MAX = 24 * 60
// More than this is not an account's list: the reply is not used.
const MAX_SUBJECTS = 500
const MAX_EXAMS = 2000
// An exam's time is milliseconds since 1970, as Tidal stores it. Outside these years it can't be one: a count of seconds
// read as milliseconds is January 1970.
const EARLIEST = Date.UTC(2000, 0, 1)
const LATEST = Date.UTC(2100, 0, 1)
// A module code (CSC2032, PHY1023A) at the start of a name, then any spaces, colons, commas or dashes, then the rest.
const MODULE_CODE = /^([A-Z]{2,5}\d{3,5}[A-Z]?)\b[\s:,-]*(.*)$/

/** What New topic says when Tidal can't be reached to add a subject, or can't add one. */
export const ADD_UNREACHABLE = "Tidal can't be reached right now, so the subject wasn't added. Try again in a minute."
const ADD_FAILED = "Tidal couldn't add the subject just now. Try again in a minute."
const ADD_FULL = 'You have the most subjects Tidal can hold. Delete one in Tidal to add another.'
const SIGN_IN = 'Sign in first.'

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Tidal's name for a subject as Blank shows it: a leading module code is the code and the rest the name; any other name is all code. */
export function splitSubjectName(whole) {
  const text = whole.replace(/\s+/g, ' ').trim()
  const found = MODULE_CODE.exec(text)
  return found ? { code: found[1], name: found[2].trim() } : { code: text, name: '' }
}

/** "subject: bad name x3, exam: bad time": the reasons with how often each came, and nothing that came from Tidal. */
function describe(drops) {
  const counts = new Map()
  for (const reason of drops) counts.set(reason, (counts.get(reason) ?? 0) + 1)
  return [...counts].map(([reason, n]) => (n > 1 ? `${reason} x${n}` : reason)).join(', ')
}

/* ---------- Subjects and exams ---------- */

/** The subjects fit to keep, and every id Tidal listed, a bad row's included (so a subject whose row turned bad is not taken for gone). */
function checkSubjects(rows, drop) {
  const subjects = []
  const listed = new Set()
  for (const row of rows) {
    if (!isObject(row)) { drop('subject: not an object'); continue }
    if (typeof row.id !== 'string' || !TIDAL_ID.test(row.id)) { drop('subject: bad id'); continue }
    if (listed.has(row.id)) { drop('subject: duplicate id'); continue }
    listed.add(row.id)
    if (typeof row.name !== 'string' || row.name.length > NAME_MAX || !row.name.trim()) { drop('subject: bad name'); continue }
    if (typeof row.color !== 'string' || !COLOUR.test(row.color)) { drop('subject: colour not #rrggbb'); continue }
    subjects.push({ tidalId: row.id, ...splitSubjectName(row.name), colour: row.color.toLowerCase() })
  }
  return { subjects, listed }
}

/** Optional text within `max` characters, trimmed; '' when left out, null when it is not text or too long. */
const optionalText = (value, max) => (value === undefined || value === null ? '' : typeof value === 'string' && value.length <= max ? value.trim() : null)

/** The exams fit to keep (each on its subject's number here, or none), and every id Tidal listed. */
function checkExams(rows, subjectOf, drop) {
  const exams = []
  const listed = new Set()
  for (const row of rows) {
    if (!isObject(row)) { drop('exam: not an object'); continue }
    if (typeof row.id !== 'string' || !TIDAL_ID.test(row.id)) { drop('exam: bad id'); continue }
    if (listed.has(row.id)) { drop('exam: duplicate id'); continue }
    listed.add(row.id)
    if (!KINDS.has(row.kind)) { drop('exam: unknown kind'); continue }
    if (typeof row.name !== 'string' || row.name.length > NAME_MAX || !row.name.trim()) { drop('exam: bad name'); continue }
    if (typeof row.at !== 'number' || !Number.isFinite(row.at) || row.at < EARLIEST || row.at > LATEST) { drop('exam: bad time'); continue }
    const location = optionalText(row.location, LOCATION_MAX)
    if (location === null) { drop('exam: bad location'); continue }
    const notes = optionalText(row.notes, NOTES_MAX)
    if (notes === null) { drop('exam: bad notes'); continue }
    const durationMin = row.durationMin ?? null
    if (durationMin !== null && (!Number.isInteger(durationMin) || durationMin < 0 || durationMin > DURATION_MAX)) { drop('exam: bad length'); continue }
    const subjectId = typeof row.subjectId === 'string' ? subjectOf.get(row.subjectId) ?? null : null
    exams.push({ tidalId: row.id, subjectId, kind: row.kind, name: row.name.trim(), at: Math.round(row.at), location, notes, durationMin })
  }
  return { exams, listed }
}

/** Brings the account's copy in step with Tidal's checked lists, in one transaction. */
function applyStudy(db, accountId, body, drop) {
  db.tx(() => {
    const { subjects, listed } = checkSubjects(body.subjects, drop)
    const stored = new Map(db.all('select id, tidal_id, code, name, colour, gone from subjects where account_id = ? and tidal_id is not null', accountId)
      .map(s => [s.tidal_id, s]))
    for (const s of subjects) {
      const row = stored.get(s.tidalId)
      if (!row) {
        db.run('insert into subjects (account_id, tidal_id, code, name, colour) values (?, ?, ?, ?, ?)', accountId, s.tidalId, s.code, s.name, s.colour)
      } else if (row.code !== s.code || row.name !== s.name || row.colour !== s.colour || row.gone) {
        db.run('update subjects set code = ?, name = ?, colour = ?, gone = 0 where id = ?', s.code, s.name, s.colour, row.id)
      }
    }
    for (const [tidalId, row] of stored) if (!listed.has(tidalId) && !row.gone) db.run('update subjects set gone = 1 where id = ?', row.id)
    // New subjects take the lowest free slots, in the order Tidal lists them.
    ensureSky(db, accountId)

    // An exam points at its subject only while Tidal lists that subject.
    const subjectOf = new Map(db.all('select id, tidal_id from subjects where account_id = ? and tidal_id is not null and gone = 0', accountId)
      .map(s => [s.tidal_id, s.id]))
    const { exams, listed: listedExams } = checkExams(body.exams, subjectOf, drop)
    const had = db.all('select * from exams where account_id = ?', accountId)
    const byTidalId = new Map(had.filter(e => e.tidal_id !== null).map(e => [e.tidal_id, e]))
    for (const e of exams) {
      const row = byTidalId.get(e.tidalId)
      const fields = [e.subjectId, e.kind, e.name, e.at, e.location, e.notes, e.durationMin]
      if (!row) {
        db.run(`insert into exams (account_id, tidal_id, subject_id, kind, name, at, location, notes, duration_min) values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          accountId, e.tidalId, ...fields)
      } else if (fields.some((value, i) => value !== [row.subject_id, row.kind, row.name, row.at, row.location, row.notes, row.duration_min][i])) {
        db.run('update exams set subject_id = ?, kind = ?, name = ?, at = ?, location = ?, notes = ?, duration_min = ? where id = ?', ...fields, row.id)
      }
    }
    // Replaced as a set: what Tidal no longer lists goes. One it lists on a row that turned bad stays as it was.
    for (const row of had) if (row.tidal_id === null || !listedExams.has(row.tidal_id)) db.run('delete from exams where id = ?', row.id)
  })
}

/**
 * The account's copy of its subjects and exams from Tidal.
 *
 * @param {{ db: object, accounts: object, client: object, enabled?: boolean, now?: () => number, everyMs?: number }} options
 *   `enabled` is false when Tidal is not set up; `now` and `everyMs` are for the tests
 */
export function openStudySync({ db, accounts, client, enabled = true, now = Date.now, everyMs = STUDY_EVERY_MS }) {
  // The last read started for each account: when, with which grant (a new grant, a new sign-in, makes a read due at once),
  // and whether it failed.
  const asked = new Map()
  const running = new Map()
  const log = logOnce()
  const hasTidalSubjects = accountId => Boolean(db.get('select 1 from subjects where account_id = ? and tidal_id is not null limit 1', accountId))

  /** Reads and applies Tidal's answer; resolves to whether it could be used. */
  async function read(accountId, grant) {
    let reply
    try {
      reply = await client.study(grant)
    } catch (err) {
      log.note(accountId, `Tidal could not be reached for the subjects and exams of account ${accountId} (${err?.name ?? 'error'}); the stored copy is used.`)
      return false
    }
    if (accounts.endIfRefused(accountId, grant, reply)) return false
    const body = reply?.status === 200 ? reply.body : null
    if (!isObject(body) || !Array.isArray(body.subjects) || !Array.isArray(body.exams) || body.subjects.length > MAX_SUBJECTS || body.exams.length > MAX_EXAMS) {
      log.note(accountId, `Tidal answered a read of the subjects and exams of account ${accountId} with something unexpected (${reply?.status}); the stored copy is used.`)
      return false
    }
    // The account may have ended or gone while Tidal was answering: nothing is written for it then.
    const current = accounts.get(accountId)
    if (!current || current.ended_reason) return false
    const drops = []
    applyStudy(db, accountId, body, reason => drops.push(reason))
    if (!drops.length) {
      log.clear(accountId)
      return true
    }
    const subjects = drops.filter(reason => reason.startsWith('subject:')).length
    log.note(accountId, `Dropped ${plural(subjects, 'subject')} and ${plural(drops.length - subjects, 'exam')} that Tidal sent for account ${accountId} ` +
      `(${describe(drops)}); the rest were kept.`)
    return true
  }

  /** One add (see add below), once it has its turn. */
  async function addNow(accountId, grant, name) {
    let reply
    try {
      reply = await client.addSubject(grant, name)
    } catch (err) {
      console.log(`Tidal could not be reached to add a subject for account ${accountId} (${err?.name ?? 'error'}); nothing was added.`)
      return { status: 503, error: ADD_UNREACHABLE }
    }
    if (accounts.endIfRefused(accountId, grant, reply)) return { status: 401, error: SIGN_IN }
    if (reply?.status === 409) return { status: 409, error: ADD_FULL }
    const drops = []
    const { subjects } = checkSubjects([reply?.status === 200 && isObject(reply.body) ? reply.body.subject : null], reason => drops.push(reason))
    if (!subjects.length) {
      console.log(`Tidal answered an add of a subject for account ${accountId} with something unexpected (${reply?.status}${drops.length ? `, ${describe(drops)}` : ''}); nothing was added.`)
      return { status: 502, error: ADD_FAILED }
    }
    // The account may have ended, or signed in again, while Tidal was answering: nothing is written for it then.
    const current = accounts.get(accountId)
    if (!current || current.ended_reason || current.grant !== grant) return { status: 401, error: SIGN_IN }
    const [made] = subjects
    let id
    db.tx(() => {
      const had = db.get('select id from subjects where account_id = ? and tidal_id = ?', accountId, made.tidalId)
      if (had) {
        db.run('update subjects set code = ?, name = ?, colour = ?, gone = 0 where id = ?', made.code, made.name, made.colour, had.id)
        id = had.id
      } else {
        id = Number(db.run('insert into subjects (account_id, tidal_id, code, name, colour) values (?, ?, ?, ?, ?)',
          accountId, made.tidalId, made.code, made.name, made.colour).lastInsertRowid)
      }
      ensureSky(db, accountId)
    })
    return { id }
  }

  return {
    /**
     * Adds the subject `name` (already tidied and checked) to the account's Tidal, or gets back the one of that name, and
     * keeps it in the account's copy at once. It waits for a read under way, and a read asked for meanwhile waits for it
     * (refresh shares it). Resolves to { id }, the subject's number here, or { status, error } with a sentence; never
     * rejects for anything Tidal does. Only for an approved Tidal account with a grant, never a sample.
     */
    async add(accountId, name) {
      while (running.has(accountId)) await running.get(accountId)
      const grant = accounts.tidalGrant(accounts.get(accountId))
      if (!grant) return { status: 401, error: SIGN_IN }
      if (!enabled) return { status: 503, error: ADD_UNREACHABLE }
      const job = addNow(accountId, grant, name)
      running.set(accountId, job.then(() => undefined, () => undefined).finally(() => running.delete(accountId)))
      return job
    },

    /**
     * Reads the account's subjects and exams from Tidal if a read is due (one since it signed in, then at most every five
     * minutes, or 30 seconds after a failed read while nothing from Tidal is stored yet), sharing a read already under
     * way. Resolves when it is over, which the client's timeout keeps to about two seconds; never rejects. Only approved
     * Tidal accounts with a grant are read, never a sample account.
     */
    refresh(accountId) {
      if (!enabled) return Promise.resolve()
      const under = running.get(accountId)
      if (under) return under
      const grant = accounts.tidalGrant(accounts.get(accountId))
      if (!grant) return Promise.resolve()
      const last = asked.get(accountId)
      const wait = last?.failed && !hasTidalSubjects(accountId) ? STUDY_RETRY_MS : everyMs
      if (last && last.grant === grant && now() - last.at < wait) return Promise.resolve()
      const entry = { at: now(), grant, failed: false }
      asked.set(accountId, entry)
      const job = read(accountId, grant)
        .then(used => { entry.failed = !used })
        .catch(err => console.error(`The subjects and exams of account ${accountId} could not be saved (${err?.code ?? err?.message}).`))
        .finally(() => running.delete(accountId))
      running.set(accountId, job)
      return job
    },
  }
}

/* ---------- The timer ---------- */

/** Tidal's timer in a reply, as Blank reads it: { active, paused, subject (Tidal's id or null), source }, or null when it isn't one. */
function timerOf(reply) {
  const timer = reply?.status === 200 && isObject(reply.body) ? reply.body.timer : null
  if (!isObject(timer) || typeof timer.active !== 'boolean') return null
  return {
    active: timer.active,
    paused: timer.paused === true,
    subject: isObject(timer.subject) && typeof timer.subject.id === 'string' ? timer.subject.id : null,
    source: typeof timer.source === 'string' ? timer.source : null,
  }
}

/**
 * Whether Tidal's timer counts the sitting: running, not paused, on the sitting's subject. A pause made by hand stays
 * until someone resumes it; an idle pause is ended by the activity Blank passes on, whose own answer then shows it running.
 */
const counts = (timer, subject) => timer.active && !timer.paused && timer.subject === subject

/** Whether the timer is Blank's own on the subject, running or paused: the one a sitting that started it may stop. */
const blanksOn = (timer, subject) => timer.active && timer.subject === subject && timer.source === 'blank'

/** Keeps `promise` in `map` under `key` while it runs (one at a time per key), logging rather than throwing what it throws. */
function track(map, key, promise) {
  const job = promise
    .catch(err => console.error(`A sitting's record of Tidal's timer could not be saved (${err?.code ?? err?.message}).`))
    .finally(() => {
      if (map.get(key) === job) map.delete(key)
    })
  map.set(key, job)
  return job
}

/**
 * Tidal's timer for sittings. Each function takes the sitting's number and its account's, and reads or writes that sitting
 * only if it is that account's. None rejects. They say how the sitting stands in Tidal: 'pending' (no answer from Tidal
 * yet), 'counting' or 'off' while it goes on; 'counted' or 'off' once finished.
 *
 * @param {{ db: object, accounts: object, client: object, enabled?: boolean, now?: () => number }} options
 */
export function openSittingTimer({ db, accounts, client, enabled = true, now = Date.now }) {
  // Under way, by sitting: settling with Tidal at the start (or again on a later activity), and the guarded stop; by
  // account and subject, a stop owed tried again. Stops are also kept by account, so a start waits for one sent before it
  // (a Done, then the next star at once).
  const settling = new Map()
  const stopping = new Map()
  const retrying = new Map()
  const stopsOut = new Map()
  const log = logOnce()

  const sittingOf = (sittingId, accountId) => db.get('select * from sittings where id = ? and account_id = ?', sittingId, accountId)
  /** The sitting as it was looked up before an await: its number and its start name it, since numbers are given again. */
  const sameSitting = (sittingId, accountId, started) =>
    db.get('select * from sittings where id = ? and account_id = ? and started = ?', sittingId, accountId, started)

  /**
   * What the sitting's calls to Tidal need ({ grant, subject: Tidal's id, detail: the topic's name, started: the sitting's
   * start, which with its number names the row, since numbers are given again once a star is deleted }), or null when it
   * can't count in Tidal.
   */
  function linkOf(sittingId, accountId) {
    if (!enabled) return null
    const grant = accounts.tidalGrant(accounts.get(accountId))
    if (!grant) return null
    const row = db.get(`select t.name, s.tidal_id, s.gone, x.started from sittings x join topics t on t.id = x.topic_id join subjects s on s.id = t.subject_id
      where x.id = ? and x.account_id = ? and t.account_id = ? and s.account_id = ?`, sittingId, accountId, accountId, accountId)
    return row?.tidal_id && !row.gone ? { grant, subject: row.tidal_id, detail: row.name, started: row.started } : null
  }

  /**
   * One call to Tidal's timer: { timer, status }, `timer` being the timer as it stands after the call, or null (logged)
   * when Tidal can't be reached (status null), refuses, or answers with something else. A status in `known` is the
   * caller's to deal with, so it is not logged as unexpected.
   */
  async function call(accountId, grant, what, request, known = []) {
    let reply
    try {
      reply = await request()
    } catch (err) {
      log.note(accountId, `Tidal could not be reached to ${what} for account ${accountId} (${err?.name ?? 'error'}); the sitting goes on without it.`)
      return { timer: null, status: null }
    }
    const status = reply?.status ?? null
    if (accounts.endIfRefused(accountId, grant, reply)) return { timer: null, status }
    const timer = timerOf(reply)
    if (!timer) {
      if (!known.includes(status)) {
        log.note(accountId, `Tidal answered a request to ${what} for account ${accountId} with something unexpected (${status}); the sitting goes on without it.`)
      }
      return { timer: null, status }
    }
    log.clear(accountId)
    return { timer, status }
  }
  const ask = async (accountId, grant, what, request) => (await call(accountId, grant, what, request)).timer
  const isOpen = (sittingId, accountId, started) => sameSitting(sittingId, accountId, started)?.ended === null

  /**
   * What Tidal's latest timer says of a sitting that goes on (`link` from linkOf): counting while it counts the sitting
   * (`counts`). Once it is no longer Blank's timer on that subject, the sitting no longer has one of its own to stop.
   */
  function heard(sittingId, accountId, link, timer) {
    db.run(`update sittings set tidal = ?, tidal_started = case when ? = 1 then tidal_started else 0 end
      where id = ? and account_id = ? and started = ? and ended is null`,
    counts(timer, link.subject) ? 'counting' : 'off', blanksOn(timer, link.subject) ? 1 : 0, sittingId, accountId, link.started)
  }

  /** Writes the sitting's word while it goes on, if Tidal has not answered for it yet. */
  const settled = (sittingId, accountId, started, word) =>
    db.run(`update sittings set tidal = ? where id = ? and account_id = ? and started = ? and tidal = 'pending' and ended is null`,
      word, sittingId, accountId, started)

  /** Resolves once every stop of the account still out is over. */
  const stopsOver = accountId => Promise.all(stopsOut.get(accountId) ?? [])

  /** Waits for `job`, a stop of the account's, keeping it among the account's stops still out until it is over. */
  async function outstanding(accountId, job) {
    let out = stopsOut.get(accountId)
    if (!out) stopsOut.set(accountId, (out = new Set()))
    out.add(job)
    await job
    out.delete(job)
    if (!out.size && stopsOut.get(accountId) === out) stopsOut.delete(accountId)
  }

  /**
   * A stop owed on the account's Tidal subject from `since` (now, unless given) on, which retryOwed tries again (the sweep,
   * for a day). A stop owed on it already keeps the later of the two, so its `since` never moves back.
   */
  const owe = (accountId, subject, since = now()) =>
    db.run(`insert into owed_stops (account_id, subject, since) values (?, ?, ?)
      on conflict (account_id, subject) do update set since = max(owed_stops.since, excluded.since)`, accountId, subject, since)

  /** Whether an open sitting of the account on Tidal subject `subject` has the timer: its finish (or the sweep's) stops it. */
  const heldOn = (accountId, subject) => !!db.get(`select 1 from sittings x
    join topics t on t.id = x.topic_id and t.account_id = x.account_id
    join subjects j on j.id = t.subject_id and j.account_id = t.account_id
    where x.account_id = ? and x.ended is null and x.tidal_started = 1 and j.tidal_id = ? limit 1`, accountId, subject)

  /**
   * The account's open sitting on Tidal subject `subject` heard from after `after` (its last activity, or its start if it
   * has none), the latest such, leaving out the sittings of topic `except` (a star being deleted) and any whose page said
   * it was left (left_at: Back, a link, any other page) and has not been heard from since: a second device still in use,
   * which a timer Blank started is handed to rather than stopped under. The slack for pings a minute apart is the
   * caller's to allow: the owner's own stop allows it (stopOwned), a stop owed tried again does not (retryOwed).
   */
  const inUseOn = (accountId, subject, after, except = 0) => db.get(`select x.id, x.started from sittings x
    join topics t on t.id = x.topic_id and t.account_id = x.account_id
    join subjects j on j.id = t.subject_id and j.account_id = t.account_id
    where x.account_id = ? and x.ended is null and x.topic_id != ? and j.tidal_id = ? and j.gone = 0
      and coalesce(x.active_at, x.started) > ? and x.left_at is null
    order by coalesce(x.active_at, x.started) desc, x.id desc limit 1`, accountId, except, subject, after)

  /** Gives the timer to sitting `to` (from inUseOn), whose own finish then makes the guarded stop. Whether it took it. */
  const handTo = (to, accountId) =>
    db.run('update sittings set tidal_started = 1 where id = ? and account_id = ? and started = ? and ended is null', to.id, accountId, to.started).changes > 0

  /**
   * Asks Tidal where the timer is and starts it on the sitting's subject unless it runs live there already (a paused one
   * is resumed by the start). Nothing is started for a sitting that has finished meanwhile, and a stop of the account's
   * still out goes first. The sitting owns the timer when its own start was answered with Blank's timer on its
   * subject, and then it alone of the account's sittings does. That holds even if it finished while the start was out,
   * in which case it stops the timer itself, so a Done pressed during the settle never leaves Tidal's timer running. If
   * the sitting has gone meanwhile (its star deleted, its number perhaps given again), the timer its start began is
   * nobody's unless an open sitting on the subject has it: the stop is owed and tried at once (retryOwed), so a sitting
   * on the subject heard from in the two minutes before (IN_USE_SLACK_MS), and since the gone one began, is handed the
   * timer and otherwise it is stopped. A start Tidal never answered at all (a timeout, or the connection dropped once it
   * was sent) may have been made, so it is taken as made, though the sitting stays 'pending': the sitting owns the timer
   * beside any other (nothing is known to have replaced theirs, so they keep it, and any stop owed stays owed), and the
   * guarded stop finds out at its finish or its star's delete, or at once if it has finished or gone by then (a start
   * never made leaves no Blank timer to stop). A start answered 404 (Tidal no longer has the subject) is off for good.
   * Until Tidal has answered at all, the sitting stays 'pending', and a later activity tries again.
   */
  async function settle(sittingId, accountId, link) {
    const { grant, subject, detail, started } = link
    db.run('update sittings set tidal_activity_at = ? where id = ? and account_id = ? and started = ?', now(), sittingId, accountId, started)
    await stopsOver(accountId)
    let timer = await ask(accountId, grant, 'read the timer', () => client.timer(grant))
    if (!timer) return
    let owned = false
    let unanswered = false
    if (!counts(timer, subject)) {
      if (!isOpen(sittingId, accountId, started)) return
      const reply = await call(accountId, grant, 'start the timer', () => client.timerAction(grant, { action: 'start', subjectId: subject, detail }), [404])
      if (reply.status === 404) {
        log.note(accountId, `Tidal no longer has the subject of a sitting of account ${accountId} (404); the sitting goes on without the timer.`)
        settled(sittingId, accountId, started, 'off')
        return
      }
      if (reply.timer) {
        timer = reply.timer
        owned = blanksOn(timer, subject)
      } else if (reply.status === null) owned = unanswered = true
      else return
    }
    let orphaned = false
    db.tx(() => {
      // Ownership passes to this sitting only if it is still there (its star may have been deleted while the start was
      // out, and its number given to a new sitting since). After an answered start it then leaves the account's other
      // sittings (a finished one whose stop is under way included), and any stop owed is dropped: a newer start has
      // replaced or resumed the timer they were about.
      const taken = owned && db.run('update sittings set tidal_started = 1 where id = ? and account_id = ? and started = ?', sittingId, accountId, started).changes > 0
      if (taken && !unanswered) {
        db.run('update sittings set tidal_started = 0 where account_id = ? and id != ? and tidal_started = 1', accountId, sittingId)
        db.run('delete from owed_stops where account_id = ?', accountId)
      }
      // Gone, and no open sitting on the subject has the timer (a finished one's stop may have been made before this
      // start landed): the stop is owed, dated as this sitting's own stop would date it with its last activity taken as
      // now (stopOwned), so the retry hands the timer only to a sitting heard from in the slack before now and since
      // this one began, and to none left before. Not once the grant has ended, as nothing can stop it then.
      orphaned = owned && !taken && !heldOn(accountId, subject) && !!accounts.tidalGrant(accounts.get(accountId))
      if (orphaned) owe(accountId, subject, Math.max(now() - IN_USE_SLACK_MS, started))
      if (!unanswered) settled(sittingId, accountId, started, counts(timer, subject) ? 'counting' : 'off')
    })
    if (orphaned) await retryOwed(accountId, subject)
    else if (owned && !isOpen(sittingId, accountId, started)) await stopOwned(sittingId, accountId, started)
  }

  /** The sitting's word while it goes on (named by its number and start). */
  function labelOf(sittingId, accountId, started) {
    const row = sameSitting(sittingId, accountId, started)
    return row && row.ended === null && (row.tidal === 'pending' || row.tidal === 'counting') ? row.tidal : 'off'
  }

  /**
   * The guarded stop, for a sitting that owns the timer (named by its number and start), one at a time per sitting. An
   * open sitting on the subject in use with this one (inUseOn: heard from since this one began, and no more than
   * IN_USE_SLACK_MS before someone was last at it, and not left since; a star being deleted, `except`, never counts its
   * own) is handed the timer instead, and Tidal is asked nothing. Otherwise, as Tidal's `stop` stops whatever timer runs,
   * Tidal is asked where the timer is first, and it is stopped only while it is Blank's own on the sitting's subject
   * (running or paused); anything else (Tidal's own, another app's, another subject's) is left alone. Either way the
   * sitting no longer owns a timer. A read or a stop that fails is owed on the subject (owe) if the sitting still had the
   * timer by then.
   */
  async function stopOwned(sittingId, accountId, started, except = 0) {
    for (let under = stopping.get(sittingId); under; under = stopping.get(sittingId)) await under
    const row = sameSitting(sittingId, accountId, started)
    if (!row?.tidal_started) return
    // Whether this sitting still had the timer: a newer start may have taken it while the stop was out (settle).
    const disown = () =>
      db.run('update sittings set tidal_started = 0 where id = ? and account_id = ? and started = ? and tidal_started = 1', sittingId, accountId, started).changes > 0
    const link = linkOf(sittingId, accountId)
    // Its subject was deleted in Tidal, which stops a timer on it, or Tidal can't be asked: nothing is left to stop.
    if (!link) return void disown()
    // In use with this sitting: heard from no more than IN_USE_SLACK_MS before someone was last at it, and since it began,
    // as takeOver judges. So a sitting left by Back before this one began, which a takeover in this same finish has just
    // judged silent, is never handed the timer back.
    const to = inUseOn(accountId, link.subject, Math.max((row.active_at ?? row.started) - IN_USE_SLACK_MS, row.started), except)
    if (to && db.tx(() => handTo(to, accountId) && disown())) return
    const job = track(stopping, sittingId, (async () => {
      const timer = await ask(accountId, link.grant, 'read the timer', () => client.timer(link.grant))
      if (timer && !blanksOn(timer, link.subject)) return void disown()
      const stopped = timer && (await ask(accountId, link.grant, 'stop the timer', () => client.timerAction(link.grant, { action: 'stop' })))
      // A stop that failed is owed while the timer was still this sitting's (a newer start has not taken it meanwhile).
      db.tx(() => {
        if (disown() && !stopped) owe(accountId, link.subject)
      })
    })())
    await outstanding(accountId, job)
  }

  /**
   * A stop owed on the account's Tidal subject, tried again (by the sweep, or a finish again on the subject), one at a
   * time per account and subject. A sitting on the subject heard from since it was owed (with no slack) is handed the
   * timer, as by a stop (stopOwned); otherwise the guarded stop. Kept while Tidal still can't be reached; dropped once
   * made, once the timer is not Blank's own on the subject, or once Tidal can't be asked at all (the account's grant has
   * ended).
   */
  async function retryOwed(accountId, subject) {
    const key = `${accountId} ${subject}`
    for (let under = retrying.get(key); under; under = retrying.get(key)) await under
    const owed = db.get('select since from owed_stops where account_id = ? and subject = ?', accountId, subject)
    if (!owed) return
    const drop = () => db.run('delete from owed_stops where account_id = ? and subject = ? and since = ?', accountId, subject, owed.since).changes > 0
    const grant = enabled ? accounts.tidalGrant(accounts.get(accountId)) : null
    if (!grant) return void drop()
    // Heard from since the stop became owed, with no slack: a sitting in use at the stop itself was handed the timer then.
    const to = inUseOn(accountId, subject, owed.since)
    if (to && db.tx(() => handTo(to, accountId) && drop())) return
    const job = track(retrying, key, (async () => {
      const timer = await ask(accountId, grant, 'read the timer', () => client.timer(grant))
      if (!timer) return
      if (!blanksOn(timer, subject)) return void drop()
      if (await ask(accountId, grant, 'stop the timer', () => client.timerAction(grant, { action: 'stop' }))) drop()
    })())
    await outstanding(accountId, job)
  }

  /**
   * At the finish of a sitting that counted in Tidal without owning the timer (`row`, as stored): it carried on a timer
   * another sitting started. It takes that sitting's place (so its guarded stop follows, and a stop owed on the subject
   * is its own now) unless another open sitting on the same subject has been in use since this one started, a second
   * device still at it; the sittings of topic `except` (a star being deleted) never count, nor does one whose page said
   * it was left and has not been heard from since. So a timer another sitting started passes to this one once that
   * sitting is finished (its stop perhaps owed), deleted, or left (Back, then another star of the subject). An owner on
   * another subject keeps its own.
   */
  function takeOver(row, accountId, except = 0) {
    const link = linkOf(row.id, accountId)
    if (!link) return
    db.tx(() => {
      const inUse = db.get(`select 1 from sittings x join topics t on t.id = x.topic_id and t.account_id = x.account_id
        join subjects j on j.id = t.subject_id and j.account_id = t.account_id
        where x.account_id = ? and x.id != ? and x.topic_id != ? and x.ended is null and j.tidal_id = ? and coalesce(x.active_at, x.started) > ?
          and x.left_at is null limit 1`,
      accountId, row.id, except, link.subject, row.started)
      if (inUse) return
      if (!db.run('update sittings set tidal_started = 1 where id = ? and account_id = ? and started = ?', row.id, accountId, row.started).changes) return
      db.run(`update sittings set tidal_started = 0 where account_id = ? and id != ? and tidal_started = 1 and topic_id in
        (select t.id from topics t join subjects j on j.id = t.subject_id and j.account_id = t.account_id where t.account_id = ? and j.tidal_id = ?)`,
      accountId, row.id, accountId, link.subject)
      db.run('delete from owed_stops where account_id = ? and subject = ?', accountId, link.subject)
    })
  }

  /** Behind a finish: the guarded stop if the sitting has the timer, and at a finish again, a stop owed on its subject. */
  async function stopsAfter(row, accountId, first) {
    const link = first ? null : linkOf(row.id, accountId)
    await stopOwned(row.id, accountId, row.started)
    if (link) await retryOwed(accountId, link.subject)
  }

  /**
   * At a sitting's finish; `first` is whether this finish is the one that ended it (the route has saved the end). The
   * first decides the word from what Tidal said last ('counted' when the timer counted the sitting; 'off' while Tidal
   * had not answered). The word never waits for Tidal (ruling R19): behind it, the guarded stop for a sitting that owns
   * the timer (or hands it on), or that takes it over (takeOver). The finish never waits for a settle still out either
   * (that settle stops what it starts itself). A finish again changes nothing but tries a stop owed on its subject
   * again. Returns { word, stopped }: `stopped` resolves once the stop behind it is over.
   */
  function finish(sittingId, accountId, first) {
    if (first) {
      db.run(`update sittings set tidal = case when tidal = 'counting' then 'counted' else 'off' end where id = ? and account_id = ?`, sittingId, accountId)
    }
    const row = sittingOf(sittingId, accountId)
    const word = row?.tidal === 'counted' ? 'counted' : 'off'
    if (first && word === 'counted' && !row.tidal_started) takeOver(row, accountId)
    // Nobody waits on the stop at a finish from the page, so what it throws is logged here rather than left unhandled.
    const stopped = row
      ? stopsAfter(row, accountId, first).catch(err => console.error(`Tidal's timer could not be stopped after a finish (${err?.code ?? err?.message}).`))
      : Promise.resolve()
    return { word, stopped }
  }

  return {
    /** At a sitting's start, without waiting for Tidal: 'pending' while it settles in the background, or 'off' when it can't count in Tidal. */
    start(sittingId, accountId) {
      const link = linkOf(sittingId, accountId)
      db.run('update sittings set tidal = ? where id = ? and account_id = ?', link ? 'pending' : 'off', sittingId, accountId)
      if (!link) return 'off'
      track(settling, sittingId, settle(sittingId, accountId, link))
      return 'pending'
    },

    /**
     * Someone is at the sitting. Waits for the start to settle, then, at most once a minute while it goes on, asks Tidal:
     * while Tidal has not answered yet, the start is tried again; while counting, the activity is passed on (keeping
     * Tidal's idle clock going); while off, Blank only looks at the timer, so another subject's or app's timer is never
     * kept going or woken by it. Answers with what Tidal said last. A sitting whose subject has gone from Tidal is off.
     * The sitting is the one with that number when the call came: its star may be deleted during the wait and the number
     * given to a new sitting, which this leaves alone (the sitting is gone, so off). `leaving`: its page says it is left
     * (kept as left_at by the route), so Tidal is asked nothing. `back`: a page opens it again after a leave ("Carry
     * on"; keepActivity), so it settles again at once, as a new start would: the timer may have been stopped or moved
     * meanwhile. Another page's ping is not `back`, so it never starts a timer he has stopped or moved meanwhile.
     */
    async activity(sittingId, accountId, { leaving = false, back = false } = {}) {
      const started = sittingOf(sittingId, accountId)?.started ?? null
      await settling.get(sittingId)
      const found = linkOf(sittingId, accountId)
      const link = found && found.started === started ? found : null
      if (!link) {
        db.run(`update sittings set tidal = 'off' where id = ? and account_id = ? and started = ? and ended is null and tidal in ('pending', 'counting')`,
          sittingId, accountId, started)
        return labelOf(sittingId, accountId, started)
      }
      if (leaving) return labelOf(sittingId, accountId, started)
      if (back) {
        db.run(`update sittings set tidal = 'pending', tidal_activity_at = null where id = ? and account_id = ? and started = ? and ended is null`,
          sittingId, accountId, started)
      }
      const at = now()
      // Claimed in one statement, so pings at the same moment make one call.
      const claimed = db.run(`update sittings set tidal_activity_at = ? where id = ? and account_id = ? and started = ? and ended is null
        and (tidal_activity_at is null or tidal_activity_at <= ?)`, at, sittingId, accountId, started, at - ACTIVITY_EVERY_MS).changes
      if (claimed) {
        const word = labelOf(sittingId, accountId, started)
        if (word === 'pending') await track(settling, sittingId, settle(sittingId, accountId, link))
        else {
          const timer = word === 'counting'
            ? await ask(accountId, link.grant, 'pass activity on', () => client.timerAction(link.grant, { action: 'activity' }))
            : await ask(accountId, link.grant, 'read the timer', () => client.timer(link.grant))
          if (timer) heard(sittingId, accountId, link, timer)
        }
      }
      return labelOf(sittingId, accountId, started)
    },

    /** The finish as the route makes it: the word at once, the stop behind it (see finish). */
    finish,

    /** The finish waited for, stop and all: for the sweep, which goes one sitting at a time. Resolves to the word. */
    async end(sittingId, accountId, first) {
      const { word, stopped } = finish(sittingId, accountId, first)
      await stopped
      return word
    },

    /** A stop owed on the account's Tidal subject, tried again (retryOwed): for the sweep, which goes one at a time. */
    retryOwed,

    /**
     * Before a star is deleted, which takes its sittings with it: the guarded stop for any of them that owns the timer,
     * and for an open one that counted in Tidal, which takes the timer over as a finish would; the star's own sittings
     * never count as in use for either. Waited for, while the rows are still there to say whose timer it is. A stop that
     * fails is owed on the subject, so it outlives them.
     */
    async beforeDelete(topicId, accountId) {
      const rows = db.all(`select * from sittings where topic_id = ? and account_id = ? and (tidal_started = 1 or (ended is null and tidal = 'counting'))`,
        topicId, accountId)
      for (const row of rows) {
        if (!row.tidal_started) takeOver(row, accountId, topicId)
        await stopOwned(row.id, accountId, row.started, topicId)
      }
    },
  }
}
