// Blank's side of an account's study data in Tidal, through the two routes the Tidal plan adds for Blank.
//
// Subjects and exams (openStudySync). Blank keeps a read copy of each account's, made from GET /internal/study/blank when
// the account signs in and then at most every five minutes while it uses Blank. A page that shows them waits for a read
// that is due, but never past the client's two-second limit: when Tidal is slow or down the stored copy answers. Subjects
// are matched by Tidal's id: a new one takes the sky's lowest free slot, a renamed or recoloured one changes in place, and
// one Tidal no longer lists is marked gone and keeps its stars. A Tidal name that starts with a module code is split into
// the code and the rest here, so the page never splits names. Exams are replaced as a set; one on no subject, or on one
// Blank doesn't have, has none.
//
// The timer (openSittingTimer). A sitting's start starts Tidal's timer on its topic's subject, with the topic's name as the
// detail, unless the timer already runs on that subject. The sitting keeps whether the timer running is Blank's own, and
// finishing it stops the timer only then, and only the first time. Activity is passed on at most once a minute.
//
// What Tidal sends is checked like anything a browser sends: a row that is not right is dropped with a log line (reasons
// only, never a name or an id from Tidal) and the rest are used. Only Tidal saying the grant has ended signs anyone out.
// Tidal being down, slow or odd never stops a page or a sitting: the sitting goes on, and says it did not count in Tidal.
// Sample accounts never call Tidal.
import { refusalOf } from './tidal-client.mjs'
import { ensureSky } from './sky-data.mjs'

export const STUDY_EVERY_MS = 5 * 60_000
export const ACTIVITY_EVERY_MS = 60_000

const TIDAL_ID = /^[A-Za-z0-9_-]{1,100}$/
const COLOUR = /^#[0-9a-f]{6}$/i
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

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Tidal's name for a subject as Blank shows it: a leading module code is the code and the rest the name; any other name is all code. */
export function splitSubjectName(whole) {
  const text = whole.replace(/\s+/g, ' ').trim()
  const found = MODULE_CODE.exec(text)
  return found ? { code: found[1], name: found[2].trim() } : { code: text, name: '' }
}

/** Log lines that are written once while they stay the same for an account, so a fault that lasts is one line. */
function logOnce() {
  const last = new Map()
  return {
    note(accountId, line) {
      if (last.get(accountId) === line) return
      last.set(accountId, line)
      console.log(line)
    },
    clear: accountId => last.delete(accountId),
  }
}

/**
 * Whether Tidal's reply says the grant has ended (revoked, declined, deleted). If so, and the account still holds that
 * grant, the account is signed out on every device; an answer about an older grant (it has signed in again since) is not.
 */
function endedBy(accounts, accountId, grant, reply) {
  const reason = refusalOf(reply)
  if (!reason) return false
  const row = accounts.get(accountId)
  if (row && row.grant === grant && !row.ended_reason) {
    console.log(`Tidal ended an account's access (${reason}); its sessions are signed out.`)
    accounts.endAccount(accountId, reason)
  }
  return true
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
    // New subjects take the lowest free slots, in the order Tidal lists them; a gone subject keeps its slot for its stars.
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
  // The last read started for each account, with the grant it used: a new grant (a new sign-in) makes a read due at once.
  const asked = new Map()
  const running = new Map()
  const log = logOnce()

  async function read(accountId, grant) {
    let reply
    try {
      reply = await client.study(grant)
    } catch (err) {
      log.note(accountId, `Tidal could not be reached for the subjects and exams of account ${accountId} (${err?.name ?? 'error'}); the stored copy is used.`)
      return
    }
    if (endedBy(accounts, accountId, grant, reply)) return
    const body = reply?.status === 200 ? reply.body : null
    if (!isObject(body) || !Array.isArray(body.subjects) || !Array.isArray(body.exams) || body.subjects.length > MAX_SUBJECTS || body.exams.length > MAX_EXAMS) {
      log.note(accountId, `Tidal answered a read of the subjects and exams of account ${accountId} with something unexpected (${reply?.status}); the stored copy is used.`)
      return
    }
    // The account may have ended or gone while Tidal was answering: nothing is written for it then.
    const current = accounts.get(accountId)
    if (!current || current.ended_reason) return
    const drops = []
    applyStudy(db, accountId, body, reason => drops.push(reason))
    if (!drops.length) return log.clear(accountId)
    const subjects = drops.filter(reason => reason.startsWith('subject:')).length
    log.note(accountId, `Dropped ${plural(subjects, 'subject')} and ${plural(drops.length - subjects, 'exam')} that Tidal sent for account ${accountId} ` +
      `(${describe(drops)}); the rest were kept.`)
  }

  return {
    /**
     * Reads the account's subjects and exams from Tidal if a read is due (one since it signed in, and then at most every
     * five minutes; a read that failed counts), sharing a read already under way. Resolves when it is over, which the
     * client's timeout keeps to about two seconds; never rejects. Only approved Tidal accounts with a grant are read, never
     * a sample account.
     */
    refresh(accountId) {
      if (!enabled) return Promise.resolve()
      const under = running.get(accountId)
      if (under) return under
      const row = accounts.get(accountId)
      if (!row || row.sample || !row.tidal_id || !row.grant || row.ended_reason || row.status !== 'approved') return Promise.resolve()
      const last = asked.get(accountId)
      if (last && last.grant === row.grant && now() - last.at < everyMs) return Promise.resolve()
      asked.set(accountId, { at: now(), grant: row.grant })
      const job = read(accountId, row.grant)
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
 * Tidal's timer for sittings. Each function takes the sitting's number and its account's (the caller has checked the
 * sitting is that account's), never rejects, and says how the sitting stands in Tidal: 'counting' or 'off' while it goes
 * on, 'counted' or 'off' once finished.
 *
 * @param {{ db: object, accounts: object, client: object, enabled?: boolean, now?: () => number }} options
 */
export function openSittingTimer({ db, accounts, client, enabled = true, now = Date.now }) {
  // Finishes under way, by sitting, so a second finish at the same moment gets the first one's answer.
  const ending = new Map()
  const log = logOnce()

  /** The account's grant, when it is one that may call Tidal: an approved Tidal account whose access has not ended. */
  function grantOf(accountId) {
    const account = accounts.get(accountId)
    const usable = enabled && account && !account.sample && account.tidal_id && !account.ended_reason && account.status === 'approved'
    return usable ? account.grant : null
  }

  /** One call to Tidal's timer: the timer as it stands after it, or null (logged) when Tidal can't be reached, refuses or answers oddly. */
  async function ask(accountId, grant, what, call) {
    let reply
    try {
      reply = await call()
    } catch (err) {
      log.note(accountId, `Tidal could not be reached to ${what} for account ${accountId} (${err?.name ?? 'error'}); the sitting goes on without it.`)
      return null
    }
    if (endedBy(accounts, accountId, grant, reply)) return null
    const timer = timerOf(reply)
    if (!timer) {
      log.note(accountId, `Tidal answered a request to ${what} for account ${accountId} with something unexpected (${reply?.status}); the sitting goes on without it.`)
      return null
    }
    log.clear(accountId)
    return timer
  }

  const stateOf = sittingId => {
    const row = db.get('select tidal, ended from sittings where id = ?', sittingId)
    return row && row.ended === null && row.tidal === 'counting' ? 'counting' : 'off'
  }
  const outcomeOf = sittingId => (db.get('select tidal from sittings where id = ?', sittingId)?.tidal === 'counted' ? 'counted' : 'off')

  /** Stops the timer if it is still Blank's on this subject. True when that went through, or there was nothing of Blank's to stop. */
  async function stopOwn(accountId, subject) {
    const grant = grantOf(accountId)
    if (!grant || !subject) return false
    const timer = await ask(accountId, grant, 'read the timer', () => client.timer(grant))
    if (!timer) return false
    // Stopped since, or now on another subject or another app's: not Blank's to stop.
    if (!(timer.active && timer.subject === subject && timer.source === 'blank')) return true
    return Boolean(await ask(accountId, grant, 'stop the timer', () => client.timerAction(grant, { action: 'stop' })))
  }

  async function finish(sittingId, accountId) {
    const sitting = db.get(`select x.tidal_started, s.tidal_id as subject from sittings x join topics t on t.id = x.topic_id
      join subjects s on s.id = t.subject_id where x.id = ? and x.account_id = ? and s.account_id = ?`, sittingId, accountId, accountId)
    const failed = sitting?.tidal_started ? !(await stopOwn(accountId, sitting.subject)) : false
    // 'counted' only for a sitting still counting, its timer stopped if it was Blank's; a failure on the way already said off.
    db.run(`update sittings set tidal = case when ? = 0 and tidal = 'counting' then 'counted' else 'off' end where id = ?`, failed ? 1 : 0, sittingId)
    return outcomeOf(sittingId)
  }

  return {
    /** At a sitting's start: counting in Tidal's timer on the topic's subject, or off. */
    async start(sittingId, accountId) {
      let state = 'off'
      let started = false
      const grant = grantOf(accountId)
      const link = grant ? db.get(`select t.name, s.tidal_id, s.gone from sittings x join topics t on t.id = x.topic_id
        join subjects s on s.id = t.subject_id where x.id = ? and x.account_id = ? and s.account_id = ?`, sittingId, accountId, accountId) : null
      if (link?.tidal_id && !link.gone) {
        const runs = timer => timer.active && !timer.paused && timer.subject === link.tidal_id
        let timer = await ask(accountId, grant, 'read the timer', () => client.timer(grant))
        if (timer && !runs(timer)) {
          timer = await ask(accountId, grant, 'start the timer', () => client.timerAction(grant, { action: 'start', subjectId: link.tidal_id, detail: link.name }))
        }
        if (timer && runs(timer)) {
          state = 'counting'
          // Blank's own timer is Blank's to stop: this start's, or one a sitting of Blank's left running on the subject.
          started = timer.source === 'blank'
        }
      }
      // The start counts as this minute's activity.
      db.run('update sittings set tidal = ?, tidal_started = ?, tidal_activity_at = ? where id = ?', state, started ? 1 : 0, state === 'counting' ? now() : null, sittingId)
      return state
    },

    /** Someone is at the sitting: passed on to Tidal at most once a minute while it counts. A failure turns it off. */
    async activity(sittingId, accountId) {
      const at = now()
      // Claimed in one statement, so pings at the same moment pass on one.
      const claimed = db.run(`update sittings set tidal_activity_at = ? where id = ? and account_id = ? and tidal = 'counting' and ended is null
        and (tidal_activity_at is null or tidal_activity_at <= ?)`, at, sittingId, accountId, at - ACTIVITY_EVERY_MS).changes
      if (claimed) {
        const grant = grantOf(accountId)
        const passed = grant ? await ask(accountId, grant, 'pass activity on', () => client.timerAction(grant, { action: 'activity' })) : null
        if (!passed) db.run(`update sittings set tidal = 'off' where id = ? and tidal = 'counting'`, sittingId)
      }
      return stateOf(sittingId)
    },

    /**
     * At a sitting's finish. `first` is whether this finish is the one that ended it: only then is Blank's timer stopped.
     * Any other finish answers as the first did (waiting for it if it is still under way).
     */
    end(sittingId, accountId, first) {
      if (!first) return ending.get(sittingId) ?? Promise.resolve(outcomeOf(sittingId))
      const job = finish(sittingId, accountId)
        .catch(err => {
          console.error(`A sitting's time in Tidal could not be saved (${err?.code ?? err?.message}).`)
          return 'off'
        })
        .finally(() => ending.delete(sittingId))
      ending.set(sittingId, job)
      return job
    },
  }
}
