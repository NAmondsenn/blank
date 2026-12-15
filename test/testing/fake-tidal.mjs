// A fake Tidal for tests: the server-to-server side of section 13.3 of the accounts design as Tidal answers Blank,
// with status codes and bodies copied from the real Tidal's internal(), swapCode and checkGrant, plus Blank's two
// routes from the Tidal plan (GET /internal/study/blank, the timer with app=blank). Test code only; it never ships.
// It knows Blank's key only: another app's timer is the 403 the real Tidal gives a key used for the wrong app.
//
// Each account's study data is kept as Tidal keeps it (study.mjs): subjects and exams that stay listed with deletedAt
// once deleted, and the one timer with the rules of appTimerAction for Blank (start by Tidal subject id: the same
// subject carries on, resuming if paused; another one is stopped first; pause, resume, stop, activity and snooze).
import http from 'node:http'
import crypto from 'node:crypto'

export const APP_KEY = 'b'.repeat(40)

const CODE_MS = 60_000
const KEEP_DELETED_MS = 90 * 24 * 60 * 60 * 1000
const REASONS = ['revoked', 'declined', 'deleted']
const APPS = ['notes', 'flashcards', 'blank']
const MIN_SESSION_MS = 10_000
const NO_SUBJECT = 'That isn’t a subject in Tidal yet. Try again in a few seconds.'

/** An answer other than 200 from a route's handler, as the real Tidal's fail() gives one. */
class Refusal {
  constructor(status, body) {
    this.status = status
    this.body = body
  }
}

const idleTimer = () => ({
  active: false, paused: false, idle: false, subjectId: null, startedAt: null, runningSince: null, accumulated: 0,
  source: null, detail: null, lastActivity: null,
})

const elapsedMs = (t, now) => (t.active ? t.accumulated + (t.paused ? 0 : now - t.runningSince) : 0)
const cleanDetail = d => (typeof d === 'string' ? d.replace(/\s+/g, ' ').trim().slice(0, 120) || null : null)
const listed = ({ id, name, color }) => ({ id, name, color })

/** The JSON body of a request, or null when there is none or it is not JSON. */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (text === '') return resolve(null)
      try { resolve(JSON.parse(text)) } catch { resolve(null) }
    })
    req.on('error', reject)
  })
}

export async function startFakeTidal({ appKey = APP_KEY } = {}) {
  const codes = new Map() // code -> { accountId, challenge, expiresAt }
  const grants = new Map() // grant -> { accountId, revokedReason: string | null }
  const studies = new Map() // account id -> { subjects, exams, timer, sessions, snoozedUntil }
  let counter = 0

  /** The study data of the account, made empty the first time it is asked for. */
  const studyOf = accountId => {
    if (!studies.has(accountId)) studies.set(accountId, { subjects: [], exams: [], timer: idleTimer(), sessions: [], snoozedUntil: 0 })
    return studies.get(accountId)
  }

  // Tidal's timerAction: stop saves a session of 10 seconds or more.
  function stopTimer(data, now) {
    const t = data.timer
    if (!t.active) return
    const elapsed = elapsedMs(t, now)
    if (elapsed >= MIN_SESSION_MS) {
      data.sessions.push({ id: crypto.randomUUID(), subjectId: t.subjectId, startTime: t.startedAt, endTime: now, duration: Math.round(elapsed / 1000), source: t.source, detail: t.detail })
    }
    data.timer = idleTimer()
  }

  // appTimerAction for Blank as the Tidal plan has it, with `activity` as the real server routes it (noteActivity).
  function timerAction(data, body, now) {
    const t = data.timer
    const action = body?.action
    if (action === 'activity') {
      if (!t.active) return
      t.lastActivity = now
      if (t.paused && t.idle) Object.assign(t, { paused: false, idle: false, runningSince: now })
    } else if (action === 'start') {
      const subject = data.subjects.find(s => s.id === body.subjectId && !s.deletedAt)
      if (!subject) throw new Refusal(404, { error: NO_SUBJECT })
      if (t.active && t.subjectId === subject.id) {
        if (t.paused) Object.assign(t, { paused: false, idle: false, runningSince: now, lastActivity: now })
        return
      }
      stopTimer(data, now)
      data.timer = { ...idleTimer(), active: true, subjectId: subject.id, startedAt: now, runningSince: now, source: 'blank', detail: cleanDetail(body.detail), lastActivity: now }
    } else if (action === 'pause') {
      if (!t.active) return
      if (!t.paused) t.accumulated += now - t.runningSince
      Object.assign(t, { paused: true, runningSince: null, idle: false })
    } else if (action === 'resume') {
      if (!t.active || !t.paused) return
      Object.assign(t, { paused: false, runningSince: now, idle: false, lastActivity: now })
    } else if (action === 'stop') {
      stopTimer(data, now)
    } else if (action === 'snooze') {
      data.snoozedUntil = now + 30 * 60_000
    } else {
      throw new Refusal(400, { error: 'Unknown timer action.' })
    }
  }

  // appTimerState for Blank: subjects as { id, name, color }, no item ids.
  function timerState(data, now) {
    const t = data.timer
    const subject = t.active ? data.subjects.find(s => s.id === t.subjectId) : null
    return {
      timer: {
        active: t.active, paused: t.paused, idle: t.idle, elapsedMs: elapsedMs(t, now), source: t.source, detail: t.detail,
        subject: subject ? listed(subject) : null,
      },
      goalSecs: 7200,
      prompt: { enabled: true, afterMins: 2, snoozedUntil: data.snoozedUntil },
      subjects: data.subjects.filter(s => !s.deletedAt).map(listed),
      sessions: data.sessions.slice(-40),
      url: null,
    }
  }

  const fake = {
    url: '',
    accounts: new Map(),
    deleted: [],
    google: false,
    // What GET /internal/study/blank answers for an account: its subjects and exams that are not deleted, `at` as stored.
    // A test may put another function here for a reply the real Tidal never gives.
    study: accountId => {
      const data = studyOf(accountId)
      return {
        subjects: data.subjects.filter(s => !s.deletedAt).map(listed),
        exams: data.exams.filter(e => !e.deletedAt).map(({ deletedAt, ...exam }) => exam),
      }
    },
    // The timer's answer for a read (body null) or an action; a test may replace it too. Throwing a Refusal answers with it.
    timer: (accountId, app, body) => {
      const data = studyOf(accountId)
      if (body) timerAction(data, body, fake.now())
      return timerState(data, fake.now())
    },
    // 'network' drops every connection; a number answers every request with that status and an empty object.
    fail: null,
    // Milliseconds every answer is held back (and so a slow Tidal).
    delay: 0,
    seen: [],
    // The clock, so a test can run a code out without waiting a minute.
    now: () => Date.now(),

    /** The account's study data as Tidal keeps it: { subjects, exams, timer, sessions }. Tests may change it. */
    studyOf,

    /** A subject in the account's Tidal, as Tidal's addSubject makes one. */
    addSubject(accountId, { id = crypto.randomUUID(), name = 'Subject', color = '#45e6cf' } = {}) {
      const subject = { id, name, color, deletedAt: null }
      studyOf(accountId).subjects.push(subject)
      return subject
    },

    /** As Tidal's deleteSubject: it stays listed with deletedAt, and a timer running on it is stopped first. */
    deleteSubject(accountId, id) {
      const data = studyOf(accountId)
      const subject = data.subjects.find(s => s.id === id)
      if (data.timer.active && data.timer.subjectId === id) stopTimer(data, fake.now())
      subject.deletedAt = fake.now()
    },

    /** An exam or coursework in the account's Tidal; `at` in milliseconds, as Tidal stores it. */
    addExam(accountId, { id = crypto.randomUUID(), kind = 'exam', name = 'Exam', subjectId = null, at = fake.now() + 30 * 86_400_000, location = '', notes = '', durationMin = null } = {}) {
      const exam = { id, kind, name, subjectId, at, location, notes, durationMin, deletedAt: null }
      studyOf(accountId).exams.push(exam)
      return exam
    },

    /** Starts the account's timer as Tidal or another app would (`source` null is Tidal itself), stopping one that runs. */
    startTimer(accountId, subjectId, { source = null, detail = null, paused = false } = {}) {
      const data = studyOf(accountId)
      const now = fake.now()
      stopTimer(data, now)
      data.timer = { ...idleTimer(), active: true, subjectId, startedAt: now, runningSince: paused ? null : now, source, detail, lastActivity: now, paused }
    },

    /** The timer actions Blank sent, in order: the bodies of POST /internal/timer. */
    timerActions() {
      return fake.seen.filter(r => r.method === 'POST' && r.path === '/internal/timer').map(r => r.body)
    },

    addAccount({ id = crypto.randomUUID(), username, displayName, status = 'approved', role = 'user' } = {}) {
      counter += 1
      const name = username ?? `user${counter}`
      const account = { id, username: name, displayName: displayName ?? name, status, role }
      fake.accounts.set(id, account)
      return account
    },

    /** What POST /api/connect/approve does: a one-time code for Blank, bound to the account and the challenge. */
    issueCode(accountId, challenge) {
      const code = crypto.randomBytes(32).toString('base64url')
      codes.set(code, { accountId, challenge, expiresAt: fake.now() + CODE_MS })
      return code
    },

    /** Every grant given to the account so far, ended or not, oldest first. */
    grantsOf(accountId) {
      return [...grants].filter(([, row]) => row.accountId === accountId).map(([grant]) => grant)
    },

    /** Ends the account's live grants. A grant that has already ended keeps the reason it ended with. */
    endGrants(accountId, reason) {
      if (!REASONS.includes(reason)) throw new TypeError(`Expected a reason of ${REASONS.join(', ')}, but got ${String(reason)}.`)
      for (const row of grants.values()) if (row.accountId === accountId && row.revokedReason === null) row.revokedReason = reason
      const account = fake.accounts.get(accountId)
      if (reason === 'declined' && account) account.status = 'declined'
      if (reason === 'deleted') {
        fake.accounts.delete(accountId)
        fake.deleted.push({ id: accountId, deletedAt: fake.now() })
      }
    },

    /** How many times a path (without its query) was asked for. */
    calls(path) {
      return fake.seen.filter(r => r.path.split('?')[0] === path).length
    },

    close() {
      server.closeAllConnections()
      return new Promise(resolve => server.close(resolve))
    },
  }

  const send = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(body))
  }

  const accountOf = account => ({ id: account.id, username: account.username, displayName: account.displayName, status: account.status, role: account.role })

  // As Tidal's checkGrant: { account } or the refusal { status, body }.
  function checkGrant(grant, { allowPending = false } = {}) {
    const unknown = { status: 401, body: { error: 'unknown_grant' } }
    if (typeof grant !== 'string' || grant === '') return unknown
    const row = grants.get(grant)
    if (!row) return unknown
    const ended = reason => ({ status: 403, body: { error: 'grant_ended', reason } })
    if (row.revokedReason !== null) return ended(row.revokedReason)
    const account = fake.accounts.get(row.accountId)
    if (!account) return ended('deleted')
    if (account.status === 'declined') return ended('declined')
    if (account.status === 'pending' && !allowPending) return ended('pending')
    return { account }
  }

  async function internal(req, res, route, record, body) {
    if (req.headers['cf-connecting-ip'] !== undefined) return send(res, 403, { error: 'Internal routes are not open from outside.' })
    if (req.headers.authorization !== `Bearer ${appKey}`) return send(res, 401, { error: 'Wrong key.' })
    const grant = req.headers['x-tidal-grant']

    if (route === '/connect/token' && req.method === 'POST') {
      // The code is used up whatever is wrong with the attempt, so it is taken before anything is checked.
      const code = typeof body?.code === 'string' ? body.code : ''
      const row = codes.get(code)
      codes.delete(code)
      const verified = row && fake.now() < row.expiresAt && typeof body.codeVerifier === 'string' &&
        crypto.createHash('sha256').update(body.codeVerifier).digest('base64url') === row.challenge
      const account = verified ? fake.accounts.get(row.accountId) : null
      if (!account || account.status === 'declined') return send(res, 400, { error: 'invalid_code' })
      const given = crypto.randomBytes(32).toString('base64url')
      grants.set(given, { accountId: account.id, revokedReason: null })
      record.accountId = account.id
      return send(res, 200, { account: accountOf(account), grant: given })
    }
    if (route === '/account' && req.method === 'GET') {
      const checked = checkGrant(grant, { allowPending: true })
      if (!checked.account) return send(res, checked.status, checked.body)
      record.accountId = checked.account.id
      return send(res, 200, { account: accountOf(checked.account) })
    }
    if (route === '/deleted-accounts' && req.method === 'GET') {
      const cutoff = fake.now() - KEEP_DELETED_MS
      return send(res, 200, { accounts: fake.deleted.filter(each => each.deletedAt >= cutoff) })
    }

    // Which app a per-account route is for, then the grant, in the order the real Tidal checks them.
    let wanted
    if (route === '/timer' && req.method === 'GET') wanted = new URL(req.url, 'http://tidal').searchParams.get('app')
    else if (route === '/timer' && req.method === 'POST') wanted = body?.app
    else if (route === '/study/blank' && req.method === 'GET') wanted = 'blank'
    else return send(res, 404, { error: 'Not found.' })
    if (!APPS.includes(wanted)) return send(res, 400, { error: 'Unknown app.' })
    if (wanted !== 'blank') return send(res, 403, { error: 'Not for this app.' })
    const checked = checkGrant(grant)
    if (!checked.account) return send(res, checked.status, checked.body)
    record.accountId = checked.account.id
    if (route === '/study/blank') return send(res, 200, fake.study(checked.account.id))
    try {
      return send(res, 200, fake.timer(checked.account.id, 'blank', req.method === 'GET' ? null : body))
    } catch (err) {
      if (err instanceof Refusal) return send(res, err.status, err.body)
      throw err
    }
  }

  const server = http.createServer(async (req, res) => {
    const record = { method: req.method, path: req.url, headers: req.headers, body: null, accountId: null }
    fake.seen.push(record)
    try {
      record.body = await readBody(req)
      if (fake.delay) {
        await new Promise(resolve => setTimeout(resolve, fake.delay))
        // The caller may have given up (or the fake closed) while it waited: there is nobody to answer.
        if (req.socket.destroyed) return
      }
      if (fake.fail === 'network') return req.socket.destroy()
      if (Number.isInteger(fake.fail)) return send(res, fake.fail, {})
      const { pathname } = new URL(req.url, 'http://tidal')
      if (pathname === '/api/auth-options' && req.method === 'GET') return send(res, 200, { google: fake.google })
      if (pathname.startsWith('/internal/')) return await internal(req, res, pathname.slice('/internal'.length), record, record.body)
      send(res, 404, { error: 'Not found.' })
    } catch (err) {
      console.error(err)
      if (!res.headersSent) send(res, 500, { error: 'Something went wrong on the server.' })
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  fake.url = `http://127.0.0.1:${server.address().port}`
  return fake
}
