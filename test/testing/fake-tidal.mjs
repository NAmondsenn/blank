// A fake Tidal for tests: the server-to-server side as Tidal answers Blank, with status codes and bodies copied
// from the real Tidal. Test code only; it never ships.
// It knows the three apps' keys, as the real Tidal does: a key it doesn't know is 401 "Wrong key.", and another app's key
// on Blank's routes is the 403 "Not for this app." the real one gives. Codes and grants are Blank's, so another app's key
// finds neither (invalid_code, unknown_grant).
//
// Each account's study data is kept as Tidal keeps it (study.mjs): subjects and exams that stay listed with deletedAt
// once deleted, and the one timer with the rules of appTimerAction for Blank (start by Tidal subject id: the same
// subject carries on, resuming if paused; another one is stopped first; pause, resume, stop and snooze), activity as
// noteActivity has it, and the idle pause as pauseIfIdle has it: a running timer an app started (not Tidal itself)
// pauses as of its last activity once nobody has done anything in any of the apps for the account's auto-pause time
// (10 minutes unless a test sets another), answering paused and idle, and the next activity from any app carries it on.
// The real server pauses every 20 seconds; the fake pauses whenever the account's data is next looked at, on its clock.
//
// The relay routes for Blank only: GET /internal/notes/list and
// /internal/notes/item?id= answer from the account's notes in Notes (notesOf, with Tidal's subject id for each), and POST
// /internal/cards adds to the deck linked to the subject (linkDeck), 409 no_deck without one. `notesState` and
// `flashcardsState` make Notes or GetFlashed 'unlinked' (503) or 'down' (502), as the real Tidal answers then.
//
// POST /internal/ai answers for an account with an AI key in Tidal (`ai.key`) with `ai.answer`: a text, or a
// function of the request's body that gives one. `ai.state` makes it answer as Tidal does when the AI can't or won't.
import http from 'node:http'
import crypto from 'node:crypto'

export const APP_KEY = 'b'.repeat(40)
/** The keys of the other two apps, Notes and GetFlashed, which the real Tidal also knows. */
export const OTHER_KEYS = { notes: 'n'.repeat(40), flashcards: 'f'.repeat(40) }

const CODE_MS = 60_000
const KEEP_DELETED_MS = 90 * 24 * 60 * 60 * 1000
const REASONS = ['revoked', 'declined', 'deleted']
const APPS = ['notes', 'flashcards', 'blank']
const MIN_SESSION_MS = 10_000
const AUTO_PAUSE_MINS = 10
const NO_SUBJECT = 'That isn’t a subject in Tidal yet. Try again in a few seconds.'
// Tidal's palette (study.mjs COLORS): a subject Blank adds takes the first colour no subject uses.
const COLORS = ['#007aff', '#30b0c7', '#34c759', '#ffcc00', '#ff9500', '#ff3b30', '#ff2d55', '#af52de', '#5856d6', '#00c7be', '#a2845e', '#8e8e93']
const MAX_SUBJECTS = 200
const cleanName = name => (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 80) : '')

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

// Tidal's pauseIfIdle: a running timer that one of the apps started pauses as of its last activity once nobody has done
// anything for the account's auto-pause time (0 is off). A timer started in Tidal itself (source null) never does.
function pauseIfIdle(data, now) {
  const t = data.timer
  if (!t.active || t.paused || !data.autoPauseMins || !APPS.includes(t.source)) return
  const last = Math.max(t.lastActivity ?? 0, t.runningSince)
  if (now - last < data.autoPauseMins * 60_000) return
  t.accumulated += Math.max(0, last - t.runningSince)
  Object.assign(t, { paused: true, idle: true, runningSince: null })
}

// Tidal's noteActivity: someone did something in one of the apps. The idle clock starts again and an idle pause ends.
function noteActivity(data, now) {
  const t = data.timer
  if (!t.active) return
  t.lastActivity = now
  if (t.paused && t.idle) Object.assign(t, { paused: false, idle: false, runningSince: now })
}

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

export async function startFakeTidal({ appKey = APP_KEY, otherKeys = OTHER_KEYS } = {}) {
  const codes = new Map() // code -> { accountId, challenge, expiresAt }; every code is Blank's
  const grants = new Map() // grant -> { accountId, revokedReason: string | null }; every grant is Blank's
  const studies = new Map() // account id -> { subjects, exams, timer, sessions, snoozedUntil, autoPauseMins }
  const keys = { ...otherKeys, blank: appKey }
  const notes = new Map() // account id -> notes in Notes
  const decks = new Map() // `${account id}/${subject id}` -> deck id
  let counter = 0

  /**
   * The study data of the account, made empty the first time it is asked for, as it stands on the fake's clock: a timer
   * idle long enough has paused by now, as the real Tidal's 20-second round would have paused it.
   */
  const studyOf = accountId => {
    if (!studies.has(accountId)) studies.set(accountId, { subjects: [], exams: [], timer: idleTimer(), sessions: [], snoozedUntil: 0, autoPauseMins: AUTO_PAUSE_MINS })
    const data = studies.get(accountId)
    pauseIfIdle(data, fake.now())
    return data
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

  // The timer for Blank, with `activity` as the real server routes it (noteActivity).
  function timerAction(data, body, now) {
    const t = data.timer
    const action = body?.action
    if (action === 'activity') {
      noteActivity(data, now)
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

  // appTimerState for Blank: subjects as { id, name, color }, no item ids; each session with its subject's name and colour
  // ('Deleted subject' in grey once there is none); url, Tidal's public address when it has one.
  function timerState(data, now) {
    const t = data.timer
    const subject = t.active ? data.subjects.find(s => s.id === t.subjectId) : null
    const named = subjectId => {
      const found = data.subjects.find(s => s.id === subjectId)
      return { name: found?.name ?? 'Deleted subject', color: found?.color ?? '#8e8e93' }
    }
    return {
      timer: {
        active: t.active, paused: t.paused, idle: Boolean(t.idle), elapsedMs: elapsedMs(t, now), source: t.source, detail: t.detail,
        subject: subject ? listed(subject) : null,
      },
      goalSecs: 7200,
      prompt: { enabled: true, afterMins: 2, snoozedUntil: data.snoozedUntil },
      subjects: data.subjects.filter(s => !s.deletedAt).map(listed),
      sessions: data.sessions.slice(-40).map(session => ({ ...session, ...named(session.subjectId) })),
      url: fake.publicUrl || null,
    }
  }

  const fake = {
    url: '',
    // Tidal's own public address (its TIDAL_PUBLIC_URL), sent as the timer's url; '' when it has none.
    publicUrl: '',
    accounts: new Map(),
    deleted: [],
    google: false,
    // What GET /internal/study/blank answers for an account, as blankStudy: its subjects and exams that are not deleted,
    // each exam with exactly its eight fields, `at` as stored, and no subject once its subject is deleted. A test may put
    // another function here for a reply the real Tidal never gives.
    study: accountId => {
      const data = studyOf(accountId)
      const live = id => data.subjects.find(s => s.id === id && !s.deletedAt) ?? null
      return {
        subjects: data.subjects.filter(s => !s.deletedAt).map(listed),
        exams: data.exams.filter(e => !e.deletedAt).map(({ id, kind, name, subjectId, at, location, notes, durationMin }) => ({
          id, kind, name, subjectId: live(subjectId)?.id ?? null, at, location, notes, durationMin,
        })),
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

    /**
     * What POST /internal/subjects/blank answers, as Tidal's blankSubject: the subject not deleted with the same name
     * (cleaned, any case), or a new one in the palette's first free colour; 400 for an empty name, 409 at 200 subjects.
     * A test may put another function here. Throwing a Refusal answers with it.
     */
    subjectNamed: (accountId, name) => {
      const data = studyOf(accountId)
      const clean = cleanName(name)
      if (!clean) throw new Refusal(400, { error: 'Give the subject a name.' })
      const live = data.subjects.filter(s => !s.deletedAt)
      const same = live.find(s => s.name.toLowerCase() === clean.toLowerCase())
      if (same) return { subject: listed(same) }
      if (live.length >= MAX_SUBJECTS) throw new Refusal(409, { error: 'This account already has 200 subjects, the most it can have. Delete one in Tidal to add another.' })
      const used = new Set(live.map(s => s.color))
      const color = COLORS.find(c => !used.has(c)) ?? COLORS[live.length % COLORS.length]
      return { subject: listed(fake.addSubject(accountId, { name: clean, color })) }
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

    /** Someone did something in Tidal, Notes or GetFlashed (not Blank): Tidal's noteActivity, which ends an idle pause. */
    activity(accountId) {
      noteActivity(studyOf(accountId), fake.now())
    },

    /** The account's auto-pause time in minutes, as its Tidal settings have it (0 is off). */
    setAutoPause(accountId, mins) {
      studyOf(accountId).autoPauseMins = mins
    },

    // 'unlinked' (no internal address set in Tidal: 503) or 'down' (Tidal could not reach the app: 502), else null.
    notesState: null,
    flashcardsState: null,
    /** The account's AI: whether it has a key in Tidal, what it answers (a text, or a function of the request's body), and
     * how it fails (a name in AI_STATES, 'not_set_up' or 'no_route'), or null. */
    ai: { key: false, answer: '', state: null },
    // A number: that many more calls of POST /internal/cards reach GetFlashed, then it is 'down'.
    flashcardsDownAfter: null,
    // Called before each POST /internal/cards is checked (a test may end a grant there).
    beforeCards: null,

    /** The account's notes in Notes as Tidal relays them, newest first: { id, title, notebookId, notebook, updatedAt,
     * blocks, subjectId } (subjectId: Tidal's subject id, or null). Tests add to it. */
    notesOf(accountId) {
      if (!notes.has(accountId)) notes.set(accountId, [])
      return notes.get(accountId)
    },

    /** Links a GetFlashed deck to the subject (Tidal's links.flashcards). */
    linkDeck(accountId, subjectId, deckId = crypto.randomUUID()) {
      decks.set(`${accountId}/${subjectId}`, deckId)
      return deckId
    },

    /** The cards that reached GetFlashed, in order: { accountId, deckId, front, back }. */
    cards: [],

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
    if (res.record) res.record.answered = true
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

  /** The app whose key the request carries, as Tidal's callerOf: 'notes', 'flashcards' or 'blank', or null. */
  function callerOf(req) {
    const header = String(req.headers.authorization ?? '')
    if (!header.startsWith('Bearer ')) return null
    return Object.keys(keys).find(app => keys[app] === header.slice(7)) ?? null
  }

  async function internal(req, res, route, record, body) {
    if (req.headers['cf-connecting-ip'] !== undefined) return send(res, 403, { error: 'Internal routes are not open from outside.' })
    const caller = callerOf(req)
    if (!caller) return send(res, 401, { error: 'Wrong key.' })
    // Codes and grants are Blank's, and the real Tidal finds one of them only for the app it was made for.
    const grant = caller === 'blank' ? req.headers['x-tidal-grant'] : undefined

    if (route === '/connect/token' && req.method === 'POST') {
      // The code is used up whatever is wrong with the attempt, so it is taken before anything is checked.
      const code = typeof body?.code === 'string' ? body.code : ''
      const row = codes.get(code)
      codes.delete(code)
      const verified = row && caller === 'blank' && fake.now() < row.expiresAt && typeof body.codeVerifier === 'string' &&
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
      // As the real deletedAccounts: strictly within the last 90 days.
      const cutoff = fake.now() - KEEP_DELETED_MS
      return send(res, 200, { accounts: fake.deleted.filter(each => each.deletedAt > cutoff) })
    }

    if (route === '/ai' && req.method === 'POST') return askAi(res, body, grant, record)

    // Which app a per-account route is for, then the grant, in the order the real Tidal checks them.
    let wanted
    if (route === '/timer' && req.method === 'GET') wanted = new URL(req.url, 'http://tidal').searchParams.get('app')
    else if (route === '/timer' && req.method === 'POST') wanted = body?.app
    else if (route === '/study/blank' && req.method === 'GET') wanted = 'blank'
    else if (route === '/subjects/blank' && req.method === 'POST') wanted = 'blank'
    else if (['/notes/list', '/notes/item'].includes(route) && req.method === 'GET') wanted = 'blank'
    else if (route === '/cards' && req.method === 'POST') wanted = 'blank'
    else return send(res, 404, { error: 'Not found.' })
    if (!APPS.includes(wanted)) return send(res, 400, { error: 'Unknown app.' })
    if (wanted !== caller) return send(res, 403, { error: 'Not for this app.' })
    if (route === '/cards' && fake.beforeCards) fake.beforeCards()
    const checked = checkGrant(grant)
    if (!checked.account) return send(res, checked.status, checked.body)
    record.accountId = checked.account.id
    if (route === '/study/blank') return send(res, 200, fake.study(checked.account.id))
    if (route.startsWith('/notes/')) return relayNotes(res, route, new URL(req.url, 'http://tidal').searchParams.get('id'), checked.account.id)
    if (route === '/cards') return relayCards(res, body, checked.account.id)
    try {
      if (route === '/subjects/blank') return send(res, 200, fake.subjectNamed(checked.account.id, body?.name))
      return send(res, 200, fake.timer(checked.account.id, 'blank', req.method === 'GET' ? null : body))
    } catch (err) {
      if (err instanceof Refusal) return send(res, err.status, err.body)
      throw err
    }
  }

  // Tidal's POST /internal/ai (aiCall, aiProblem), in its order: the grant, whether AI is set up, the request, the key, then
  // the hour's limit and what Anthropic said.
  const AI_STATES = {
    refused: [422, { error: 'refused' }],
    too_long: [422, { error: 'too_long' }],
    busy: [429, { error: 'busy' }],
    key_refused: [502, { error: 'provider', message: 'Anthropic refused your AI key. Check it in Tidal.' }],
    provider_busy: [502, { error: 'provider', message: 'Anthropic is busy. Try again in a minute.' }],
    timeout: [504, { error: 'timeout' }],
    odd: [500, { error: 'Something went wrong on the server.' }],
  }
  function askAi(res, body, grant, record) {
    const { key, answer, state } = fake.ai
    if (state === 'no_route') return send(res, 404, { error: 'Not found.' }) // a Tidal from before it had any AI
    const checked = checkGrant(grant)
    if (!checked.account) return send(res, checked.status, checked.body)
    record.accountId = checked.account.id
    if (state === 'not_set_up') return send(res, 503, { error: 'not_set_up', message: "AI isn't set up on this server." })
    const bad = message => send(res, 400, { error: 'bad_request', message })
    if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('Send a JSON object.')
    if (body.tier !== 'fast' && body.tier !== 'strong') return bad('tier must be fast or strong.')
    if (!Number.isInteger(body.maxTokens) || body.maxTokens < 1 || body.maxTokens > 16000) return bad('maxTokens must be a whole number from 1 to 16000.')
    if (!Array.isArray(body.content) || !body.content.length) return bad('content must be a list with something in it.')
    if (!body.content.every(part => part?.type === 'text' && typeof part.text === 'string' && part.text)) return bad('A text part needs text.')
    if (!key) return send(res, 409, { error: 'no_key' })
    if (AI_STATES[state]) return send(res, ...AI_STATES[state])
    return send(res, 200, { text: typeof answer === 'function' ? answer(body) : answer })
  }

  const STATES = {
    unlinked: app => ({ status: 503, body: { error: `${app} is not linked to Tidal on this server.` } }),
    down: app => ({ status: 502, body: { error: `${app} could not be reached.` } }),
  }

  // As Tidal's relay: the list with each note's headings from its blocks, or one note; a note not there is Notes' 404.
  function relayNotes(res, route, id, accountId) {
    if (fake.notesState) {
      const { status, body } = STATES[fake.notesState]('Notes')
      return send(res, status, body)
    }
    const all = fake.notesOf(accountId)
    if (route === '/notes/list') {
      return send(res, 200, {
        notes: all.map(({ blocks, ...n }) => ({
          ...n, headings: blocks.filter(b => b.type === 'heading').map(b => ({ level: b.level, text: b.text })),
        })),
      })
    }
    const note = all.find(n => n.id === id)
    if (!note) return send(res, 404, { error: 'Not found.' })
    const { notebook, ...rest } = note
    return send(res, 200, { note: rest })
  }

  // As Tidal's POST /internal/cards: the subject's deck, or 409 no_deck; 1 to 50 cards; then GetFlashed's { added }.
  function relayCards(res, body, accountId) {
    if (!Array.isArray(body?.cards) || !body.cards.length || body.cards.length > 50) return send(res, 400, { error: 'Send 1 to 50 cards.' })
    // A subject deleted in Tidal (study.mjs cardsForDeck).
    if (studyOf(accountId).subjects.some(x => x.id === body.subjectId && x.deletedAt)) return send(res, 404, { error: 'Subject not found.' })
    const deckId = decks.get(`${accountId}/${body.subjectId}`)
    if (!deckId) return send(res, 409, { error: 'This subject has no GetFlashed deck yet.', code: 'no_deck' })
    if (fake.flashcardsDownAfter !== null && fake.flashcardsDownAfter-- <= 0) fake.flashcardsState = 'down'
    if (fake.flashcardsState) {
      const { status, body: said } = STATES[fake.flashcardsState]('GetFlashed')
      return send(res, status, said)
    }
    for (const c of body.cards) fake.cards.push({ accountId, deckId, front: c.front, back: c.back })
    return send(res, 200, { added: body.cards.length })
  }

  const server = http.createServer(async (req, res) => {
    // answered: the reply has been sent (as the state stood then).
    const record = { method: req.method, path: req.url, headers: req.headers, body: null, accountId: null, answered: false }
    res.record = record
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
