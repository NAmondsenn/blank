// Blank's server: JSON API, uploads, signing in through Tidal and the built page. No packages, only Node's built-ins.
// The settings are listed in README.md and read by config.mjs; signing in is auth.mjs, accounts and sessions accounts.mjs,
// subjects, exams and the timer from Tidal tidal-sync.mjs, what visitors see preview.mjs, room for files storage.mjs.
import { createServer } from 'node:http'
import { createWriteStream, mkdirSync, renameSync, unlinkSync } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { join, extname, resolve, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { readConfig } from './config.mjs'
import { openDb } from './db.mjs'
import { addressOf, isHttps, rateKey, rateLimit, sameOrigin, takeAll } from './http.mjs'
import { tidalClient } from './tidal-client.mjs'
import { openAccounts, isOwnFile, newFileName } from './accounts.mjs'
import { openFlowKey, flowCookie, authStart, authCallback, sessionFor, sessionToken, sessionCookie, clearSessionCookie, googleOffer, within } from './auth.mjs'
import { startDeletedSweep, startSampleSweep } from './deleted.mjs'
import { repeat } from './repeat.mjs'
import { openStudySync, openSittingTimer } from './tidal-sync.mjs'
import { previewData, previewCache } from './preview.mjs'
import { ROW_BYTES, openStorage } from './storage.mjs'
import { topicStats, mostMissed, suggestions, sittingSummary, todayLabel, nextExam, brightFigures, weekFigures, novaUnseen } from './stats.mjs'
import { starState, sittingEffect, lifeLine, mostUrgent } from './stars.mjs'
import { ensureSky, subjectsOf, examsOf, topicHistory, accountTopics, skyStar } from './sky-data.mjs'
import { seedSample, addSampleSubject } from './seed.mjs'
import { MAX_SECONDS, keepActivity, openSitting, latestOpenSitting, startIdleSweep } from './sittings.mjs'

// Days and weeks are London's (Tonight's date, "this week", how far off an exam is).
process.env.TZ ||= 'Europe/London'

// A start that cannot work until someone changes something exits with 78 (EX_CONFIG), which a service unit can be told
// not to retry.
const EX_CONFIG = 78
let config
try {
  config = readConfig(process.env)
} catch (err) {
  console.error(err.message)
  process.exit(EX_CONFIG)
}
const PREVIEW = config.preview
const DATA = config.dataDir
const DIST = config.distDir
const FILES = join(DATA, 'files')
const MAX_UPLOAD = 60 * 1024 * 1024
const MAX_JSON = 4 * 1024 * 1024
// The most sample accounts there may be at once: anyone can press the button, and each is about 80 kB of rows.
const SAMPLE_MAX = 500

let db
let flow
try {
  db = openDb(DATA)
  mkdirSync(FILES, { recursive: true, mode: 0o700 })
  flow = flowCookie(openFlowKey(DATA))
} catch (err) {
  console.error(`The data folder could not be opened (${err.code ?? err.message}); the server will not start.`)
  process.exit(EX_CONFIG)
}
const client = tidalClient({ url: config.tidalUrl, appKey: config.appKey })
const accounts = openAccounts(db, { adminId: config.adminId, client, filesDir: FILES, preview: PREVIEW })
const tidalOn = Boolean(config.tidalUrl && config.appKey)
const study = openStudySync({ db, accounts, client, enabled: tidalOn })
const timer = openSittingTimer({ db, accounts, client, enabled: tidalOn })
const storage = openStorage({
  filesDir: FILES, adminId: config.adminId, db,
  userLimit: config.filesLimitBytes, sampleLimit: config.sampleFilesLimitBytes, minFree: config.minFreeBytes,
})
// The made-up sky for visitors, worked out at most once a minute.
const preview = previewCache({ compute: previewData })
// In 15 minutes, each visitor may start 30 sign-ins (an IPv6 visitor counted by their /64) and make 5 sample accounts (an
// IPv6 visitor counted by their /56, a home line's usual size). See rateKey. Across everyone, at most 60 sample accounts
// are made in an hour, so however many addresses are used, filling the sample's 500 takes over eight hours. That bounds
// the harm, not stops it: someone who keeps at it can still keep the sample busy for others.
const startLimit = rateLimit({ windowMs: 15 * 60_000, max: 30 })
const sampleLimit = rateLimit({ windowMs: 15 * 60_000, max: 5 })
const samplesAll = rateLimit({ windowMs: 60 * 60_000, max: 60 })
const authContext = { config, flow, limit: startLimit, client, accounts }
const googleOffered = googleOffer({ client, enabled: Boolean(config.tidalUrl) })

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

const now = () => Date.now()

// ---------- helpers ----------

async function readBody(req, limit) {
  const chunks = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > limit) throw new HttpError(413, 'That is too much to send at once.')
    chunks.push(c)
  }
  return Buffer.concat(chunks)
}

/** A request's JSON body, which is always an object (an empty body is an empty one): null, a list or a bare value is a
 * 400, so a route can read its fields without checking first. */
async function readJson(req) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'Expected JSON.')
  let body
  try { body = JSON.parse((await readBody(req, MAX_JSON)).toString('utf8') || '{}') } catch (e) {
    if (e instanceof HttpError) throw e
    throw new HttpError(400, 'That JSON could not be read.')
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Expected a JSON object.')
  return body
}

/** A JSON reply, never kept by a browser or a cache unless `headers` says otherwise. */
function send(res, status, body, headers = {}) {
  const json = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers })
  res.end(json)
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const str = (v, max = 200) => {
  if (typeof v !== 'string') throw new HttpError(400, 'Expected text.')
  const t = v.trim()
  if (!t || t.length > max) throw new HttpError(400, 'Text is missing or too long.')
  return t
}
const int = v => {
  const n = Number(v)
  if (!Number.isInteger(n) || n < 0) throw new HttpError(400, 'Expected a whole number.')
  return n
}

function own(table, id, accountId) {
  const row = db.get(`select * from ${table} where id = ? and account_id = ?`, int(id), accountId)
  if (!row) throw new HttpError(404, 'Not found.')
  return row
}

/**
 * Sitting `s`, looked up before the body was read, as it is now: by its account and its start too, since a sitting
 * deleted meanwhile with its star may have given its number to a new sitting, another account's or this one's. Gone, it
 * is a 404.
 */
function sameSitting(s, accountId) {
  const row = db.get('select * from sittings where id = ? and account_id = ? and started = ?', s.id, accountId, s.started)
  if (!row) throw new HttpError(404, 'Not found.')
  return row
}

/** The account's subject, for something new in it: one deleted in Tidal keeps its stars but takes nothing new. */
function openSubject(id, accountId) {
  const subject = own('subjects', id, accountId)
  if (subject.gone) throw new HttpError(409, 'That subject was removed in Tidal.')
  return subject
}

// What a source's count counts, by kind.
const COUNTED = { pdf: 'slides', template: 'prompts', note: 'blocks' }
const itemsIn = (kind, content) => (Array.isArray(content[COUNTED[kind]]) ? content[COUNTED[kind]].length : 0)

/** A source as the pages read it; `full` with its content. Without, its count is the kept one (item_count), so a list
 * never parses every source (ruling R30): its row needs no content then. */
function sourceOut(s, full = true) {
  const content = full ? JSON.parse(s.content) : null
  const meta = { [COUNTED[s.kind] ?? 'blocks']: full ? itemsIn(s.kind, content) : s.item_count ?? 0 }
  return { id: s.id, subjectId: s.subject_id, kind: s.kind, title: s.title, updated: s.updated, meta, ...(full ? { content } : {}) }
}

// What an account may keep (ruling R30), a sample less; the admin has no caps. Each refusal says how to make room.
const fmt = n => n.toLocaleString('en-GB')
const capFor = (account, user, sample) => (account.admin ? Infinity : account.sample ? sample : user)
const ROUNDS_MAX = 200
// A sample's sittings and rounds, by count (ruling R35); other accounts have no cap on either.
const SAMPLE_SITTINGS = 1000
const SAMPLE_ROUNDS = 5000
const POINTS_MAX = 2000
const CARDS_AT_ONCE = 200
const bytesOf = (...texts) => texts.reduce((n, t) => n + Buffer.byteLength(t), 0)

/** Refuses (507) `bytes` more in a sample's rows when they would go past its room (storage.mjs roomForRows): a new row
 * counts ROW_BYTES besides its text. */
function roomForRows(account, bytes) {
  const refused = storage.roomForRows(account, bytes)
  if (refused) throw new HttpError(507, refused)
}

function topicOut(t, withHistory = false, h = topicHistory(db, t.account_id, t.id)) {
  const points = JSON.parse(t.points)
  const base = {
    id: t.id, subjectId: t.subject_id, sourceId: t.source_id, sourceKind: t.source_kind, name: t.name,
    selection: JSON.parse(t.selection), pointCount: points.length, updated: t.updated,
    stats: topicStats(t, h.sittings, h.bySitting),
  }
  if (!withHistory) return base
  return {
    ...base,
    points,
    mostMissed: mostMissed(points, h.rounds),
    sittings: h.sittings.filter(s => h.bySitting.has(s.id)).reverse().map(s => {
      const rounds = h.bySitting.get(s.id)
      return {
        id: s.id, started: s.started, seconds: s.seconds, target: s.target, ...sittingSummary(s, rounds),
        rounds: rounds.map(r => ({ n: r.n, kind: r.kind, mode: r.mode, got: r.got, total: r.total })),
      }
    }),
  }
}

// Key facts are marked inside notes; a subject's key facts are every marked block in its notes.
function keyFacts(accountId, subjectId) {
  const facts = []
  for (const s of db.all(`select * from sources where account_id = ? and subject_id = ? and kind = 'note' order by title`, accountId, subjectId)) {
    const { blocks = [] } = JSON.parse(s.content)
    let heading = s.title
    blocks.forEach((b, i) => {
      if (b.type === 'heading') heading = b.text
      if (b.keyFact) facts.push({ key: `${s.id}:${i}`, text: b.text || '', image: b.src || null, note: s.title, heading })
    })
  }
  return facts
}

// ---------- routes ----------

const routes = []
// opts.auth: false for a route anyone may use. opts.room: false for a change that needs no room on the disk (signing
// out) or asks for its own (an upload).
const route = (method, pattern, handler, opts = {}) => {
  const keys = []
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)' }) + '$')
  routes.push({ method, re, keys, handler, auth: opts.auth !== false, room: opts.room !== false })
}

// Who is signed in (type Me). A check with Tidal that is due is waited for (up to 5 seconds), so someone approved or
// signed out in Tidal sees it now rather than a minute later. Works for a waiting account; never cached.
route('GET', '/api/me', async (req, res) => {
  const who = sessionFor(req, res, accounts)
  if (who) await within(who.checked, 5000)
  // Read again: the check may have changed the account or ended its sessions.
  const live = who ? accounts.session(who.token) : null
  send(res, 200, { account: live ? accounts.publicAccount(live.account) : null, tidalUrl: config.tidalPublicUrl, preview: PREVIEW })
}, { auth: false })

// Whether the sign-in card offers Google, as Tidal says.
route('GET', '/api/auth-options', async (req, res) => send(res, 200, { google: await googleOffered() }), { auth: false })

// Signs this device out, and only this one. Signed in or not, it ends with no cookie.
// The browser is told to drop what it cached for Blank (uploaded PDFs among it), so the next person on a shared device
// can't open them from the cache; the page clears what it kept itself.
route('POST', '/api/logout', (req, res) => {
  accounts.endSession(sessionToken(req))
  res.setHeader('Set-Cookie', clearSessionCookie(req))
  send(res, 200, { ok: true }, { 'Clear-Site-Data': '"cache"' })
}, { auth: false, room: false })

// The preview's sample: each press makes a new account with the sample sky and signs this browser in to it (any session
// it had ends). Only in the preview; Tidal is never asked; the account and its files go a day later (deleted.mjs).
route('POST', '/api/preview/sample', (req, res) => {
  if (!PREVIEW) throw new HttpError(404, 'Not found.')
  if (accounts.sampleCount() >= SAMPLE_MAX) throw new HttpError(503, 'The sample is full right now. Try again later.')
  // Both limits are asked before either is used, so a press refused by one uses nothing of the other.
  const refused = takeAll([[sampleLimit, rateKey(addressOf(req), 56)], [samplesAll, 'everyone']], now())
  if (refused === 0) throw new HttpError(429, 'Too many sample accounts from here. Try again in a few minutes.')
  if (refused === 1) throw new HttpError(503, 'The sample is busy right now. Try again later.')
  accounts.endSession(sessionToken(req))
  const token = accounts.startSample((id, at) => seedSample(db, id, at))
  res.setHeader('Set-Cookie', sessionCookie(req, token))
  send(res, 200, { ok: true })
}, { auth: false })

// For visitors who have not signed in (type PreviewData): a made-up sky and this week's made-up numbers, never any
// account's (preview.mjs), the same for everyone and worked out once a minute, so caches may keep it for that minute. No
// session is read, so the reply never sets a cookie.
route('GET', '/api/preview', (req, res) => send(res, 200, preview(), { 'Cache-Control': 'public, max-age=60' }), { auth: false })

// The pages that show subjects or exams first read them from Tidal when a read is due (study.refresh, at most about two
// seconds); otherwise, or when Tidal is slow or down, they answer from the stored copy.
route('GET', '/api/sky', async (req, res, { account }) => {
  await study.refresh(account.id)
  const at = now()
  const subjects = subjectsOf(db, account.id, at)
  send(res, 200, { subjects, stars: accountTopics(db, account.id, at).map(skyStar) })
})

route('GET', '/api/home', async (req, res, { account }) => {
  await study.refresh(account.id)
  const at = now()
  const subjects = subjectsOf(db, account.id, at)
  const topics = accountTopics(db, account.id, at)
  const stars = topics.map(skyStar)
  const { week, healed } = weekFigures(topics, at)
  // A sample account is never linked to Tidal, so its week says nothing about Tidal (null; his look, 17 December).
  if (account.sample) week.inTidal = null
  send(res, 200, {
    subjects, stars, today: todayLabel(at), nextExam: nextExam(examsOf(db, account.id), at), bright: brightFigures(stars),
    week, healed, novaUnseen: novaUnseen(topics, at), suggestions: suggestions(subjects, topics, at), open: latestOpenSitting(db, account.id, at),
  })
})

// A subject added in New topic (his look, 17 December): its name with its spaces gathered, at most SUBJECT_NAME
// characters. A Tidal account's is made in Tidal and kept here at once (tidal-sync.mjs); a sample's is made here only
// (seed.mjs). A name the same as a subject's gives that subject back. Answers { subject } as the pages read subjects.
const SUBJECT_NAME = 80
route('POST', '/api/subjects', async (req, res, { account }) => {
  const b = await readJson(req)
  const name = typeof b.name === 'string' ? b.name.replace(/\s+/g, ' ').trim() : ''
  if (!name) throw new HttpError(400, 'Give the subject a name.')
  if (name.length > SUBJECT_NAME) throw new HttpError(400, `A subject's name can be up to ${SUBJECT_NAME} characters.`)
  let added
  if (account.sample) {
    roomForRows(account, ROW_BYTES + bytesOf(name))
    added = addSampleSubject(db, account.id, name)
  } else {
    added = await study.add(account.id, name)
  }
  if (added.error) throw new HttpError(added.status, added.error)
  send(res, 200, { subject: subjectsOf(db, account.id, now()).find(s => s.id === added.id) })
})

route('GET', '/api/sources', async (req, res, { account }) => {
  await study.refresh(account.id)
  const rows = db.all('select id, subject_id, kind, title, updated, item_count from sources where account_id = ? order by updated desc', account.id)
  send(res, 200, { sources: rows.map(s => sourceOut(s, false)), subjects: subjectsOf(db, account.id, now()) })
})

route('GET', '/api/sources/:id', (req, res, { account, params }) => send(res, 200, sourceOut(own('sources', params.id, account.id))))

// A note's lines (ruling R30, his look of 17 December: he writes notes in Blank): at most NOTE_LINES, each a heading, a
// paragraph or a point of at most NOTE_LINE characters, kept with only its words, level or depth and key fact mark. Text
// only: a note made here never holds a picture.
const NOTE_LINES = 2000
const NOTE_LINE = 4000
const NOTE_TYPES = new Set(['heading', 'para', 'bullet'])
const inRange = (v, low, high, fallback) => (Number.isInteger(v) && v >= low && v <= high ? v : fallback)
function noteBlock(b) {
  if (!NOTE_TYPES.has(b.type) || typeof b.text !== 'string') throw new HttpError(400, 'That note could not be read.')
  if (b.text.length > NOTE_LINE) throw new HttpError(400, `A line in a note can be up to ${fmt(NOTE_LINE)} characters.`)
  const out = b.type === 'heading' ? { type: b.type, level: inRange(b.level, 1, 6, 1), text: b.text }
    : b.type === 'bullet' ? { type: b.type, depth: inRange(b.depth, 0, 6, 0), text: b.text }
      : { type: b.type, text: b.text }
  return b.keyFact === true ? { ...out, keyFact: true } : out
}

// A PDF source names one of the account's own uploads, so its pages can be served to the account that made it.
function checkSourceContent(kind, content, accountId) {
  if (!content || typeof content !== 'object') throw new HttpError(400, 'The source has no content.')
  if (kind === 'template') {
    if (!Array.isArray(content.prompts) || content.prompts.length > 200 || !content.prompts.every(isObject)) {
      throw new HttpError(400, 'That template could not be read.')
    }
    content.prompts = content.prompts.map(p => ({ prompt: String(p.prompt || '').slice(0, 300), answer: String(p.answer || '').slice(0, 4000) }))
  } else if (kind === 'pdf') {
    if (!isOwnFile(content.file, accountId, '.pdf')) throw new HttpError(400, 'That file could not be found.')
    if (!Array.isArray(content.slides) || content.slides.length > 600) throw new HttpError(400, 'Those slides could not be read.')
  } else if (kind === 'note') {
    if (!Array.isArray(content.blocks) || !content.blocks.every(isObject)) throw new HttpError(400, 'That note could not be read.')
    if (content.blocks.length > NOTE_LINES) throw new HttpError(400, `A note can hold up to ${fmt(NOTE_LINES)} lines.`)
    return { blocks: content.blocks.map(noteBlock) }
  } else throw new HttpError(400, 'That kind of source is unknown.')
  return content
}

route('POST', '/api/sources', async (req, res, { account }) => {
  const b = await readJson(req)
  const subject = openSubject(b.subjectId, account.id)
  const kind = String(b.kind)
  const content = checkSourceContent(kind, b.content, account.id)
  const title = str(b.title)
  const cap = capFor(account, 500, 50)
  if (db.get('select count(*) as n from sources where account_id = ?', account.id).n >= cap) {
    throw new HttpError(507, `${account.sample ? 'The sample can' : 'You can'} keep up to ${fmt(cap)} PDFs and notes. Remove a PDF to make room.`)
  }
  const text = JSON.stringify(content)
  roomForRows(account, ROW_BYTES + bytesOf(title, text))
  const r = db.run('insert into sources (account_id, subject_id, kind, title, content, item_count, created, updated) values (?, ?, ?, ?, ?, ?, ?, ?)',
    account.id, subject.id, kind, title, text, itemsIn(kind, content), now(), now())
  send(res, 201, sourceOut(db.get('select * from sources where id = ? and account_id = ?', r.lastInsertRowid, account.id)))
})

// The source is looked up again once the body has arrived: it may have been removed meanwhile (a 404 then).
route('PUT', '/api/sources/:id', async (req, res, { account, params }) => {
  own('sources', params.id, account.id)
  const b = await readJson(req)
  const s = own('sources', params.id, account.id)
  const title = b.title != null ? str(b.title) : s.title
  const checked = b.content != null ? checkSourceContent(s.kind, b.content, account.id) : null
  const content = checked ? JSON.stringify(checked) : s.content
  roomForRows(account, bytesOf(title, content) - bytesOf(s.title, s.content))
  db.run('update sources set title = ?, content = ?, item_count = ?, updated = ? where id = ? and account_id = ?',
    title, content, checked ? itemsIn(s.kind, checked) : s.item_count, now(), s.id, account.id)
  send(res, 200, sourceOut(db.get('select * from sources where id = ? and account_id = ?', s.id, account.id)))
})

// A source goes once no star is made from it, and its PDF with it once nothing of the account names that file.
const SOURCE_WORD = { pdf: 'PDF', note: 'note', template: 'template' }
route('DELETE', '/api/sources/:id', (req, res, { account, params }) => {
  const s = own('sources', params.id, account.id)
  const stars = db.get('select count(*) as n from topics where source_id = ? and account_id = ?', s.id, account.id).n
  if (stars) throw new HttpError(409, `This ${SOURCE_WORD[s.kind] ?? 'source'} is used by ${stars} ${stars === 1 ? 'topic' : 'topics'}.`)
  const file = s.kind === 'pdf' ? JSON.parse(s.content).file : null
  db.run('delete from sources where id = ? and account_id = ?', s.id, account.id)
  if (typeof file === 'string') storage.removeUnused(account.id, [file])
  send(res, 200, { ok: true })
})

route('GET', '/api/keyfacts/:subjectId', (req, res, { account, params }) => {
  const subject = own('subjects', params.subjectId, account.id)
  send(res, 200, { facts: keyFacts(account.id, subject.id) })
})

// What each kind of upload starts with, so its type is what its bytes are and not only what was said of it.
const MAGIC = { '.pdf': Buffer.from('%PDF-'), '.jpg': Buffer.from([0xff, 0xd8, 0xff]) }
const NOT_A = { '.pdf': "That file isn't a PDF.", '.jpg': "That photo isn't a JPEG." }

/**
 * Passes an upload of the kind `ext` on, counting it (past MAX_UPLOAD it stops), and checks its first bytes. Once they
 * are not the kind's, `wrong` is set and nothing more is passed on, while the rest is still read, so the answer can be
 * sent and the connection kept.
 */
function checkedUpload(ext) {
  const magic = MAGIC[ext]
  let head = Buffer.alloc(0)
  let seen = 0
  const check = new Transform({
    transform(chunk, _encoding, done) {
      seen += chunk.length
      if (seen > MAX_UPLOAD) return done(new HttpError(413, 'That file is too large.'))
      if (check.wrong) return done()
      if (head.length < magic.length) {
        head = Buffer.concat([head, chunk.subarray(0, magic.length - head.length)])
        if (!head.equals(magic.subarray(0, head.length))) {
          check.wrong = true
          return done()
        }
      }
      done(null, chunk)
    },
    flush(done) {
      if (head.length < magic.length) check.wrong = true
      done()
    },
  })
  check.wrong = false
  return check
}

// An upload is refused before any of it is written when the account has no room left for it, or the data disk is nearly
// full (storage.mjs); its room is held while it arrives, so two at once can't both slip under the limit. It is typed by
// its first bytes, and arrives under a .part name, taking its own only once it is whole: a file cut short (a crash, a
// reader gone) never stands under a name a row could use, and the hourly sweep clears what a crash leaves.
route('POST', '/api/uploads', async (req, res, { account, url }) => {
  const kind = url.searchParams.get('kind')
  const type = req.headers['content-type'] || ''
  const ext = kind === 'pdf' && type === 'application/pdf' ? '.pdf' : kind === 'photo' && type === 'image/jpeg' ? '.jpg' : null
  if (!ext) throw new HttpError(415, 'Only PDFs and JPEG photos can be uploaded.')
  const size = Number(req.headers['content-length'] || 0)
  if (!size || size > MAX_UPLOAD) throw new HttpError(413, 'That file is too large.')
  const room = storage.reserve(accounts.get(account.id), size)
  if (room.refused) throw new HttpError(room.status, room.refused)
  try {
    const name = newFileName(account.id, ext)
    const path = join(FILES, name)
    const part = `${path}.part`
    const check = checkedUpload(ext)
    try { await pipeline(req, check, createWriteStream(part, { mode: 0o600 })) } catch (e) {
      removeFile(part)
      throw e instanceof HttpError ? e : new HttpError(400, 'The upload failed.')
    }
    if (check.wrong) {
      removeFile(part)
      throw new HttpError(415, NOT_A[ext])
    }
    // The account may have been signed out, run out or removed while the file arrived: then the file goes with it.
    if (!accounts.live(account.id)) {
      removeFile(part)
      throw new HttpError(401, 'Sign in first.')
    }
    renameSync(part, path)
    send(res, 201, { file: name })
  } finally {
    room.release()
  }
}, { room: false })

function removeFile(path) {
  try { unlinkSync(path) } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
}

/**
 * Sends a file: opened first, so one that is gone (or isn't a file) is a 404 before anything is said, then its headers
 * with its size, then its bytes through pipeline, which ends the file's stream however the reply ends, a reader who
 * goes away part-way included; the file is closed after. One that can't be read is the server's fault (a 500, logged).
 * Once the headers are out, a failure can only end the reply.
 */
async function sendFile(req, res, file, headers) {
  let handle
  try { handle = await open(file, 'r') } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') throw new HttpError(404, 'Not found.')
    throw e
  }
  try {
    const info = await handle.stat()
    if (!info.isFile()) throw new HttpError(404, 'Not found.')
    res.writeHead(200, { ...headers, 'Content-Length': info.size })
    if (req.method === 'HEAD') return void res.end()
    await pipeline(handle.createReadStream({ autoClose: false }), res)
  } catch (e) {
    if (!res.headersSent) throw e
    res.destroy()
    if (!GONE_AWAY.has(e?.code)) console.error(`A file could not be sent (${e?.code ?? e?.message}).`)
  } finally {
    await handle.close().catch(() => {})
  }
}
// How a reply ends when the reader has gone: nothing to log.
const GONE_AWAY = new Set(['ERR_STREAM_PREMATURE_CLOSE', 'ECONNRESET', 'EPIPE'])

// A photo of his page is never kept by the browser, so another account on a shared device can't be shown it from the
// cache (as Notes serves pictures). A PDF keeps its year: its name never names another file.
route('GET', '/api/files/:name', async (req, res, { account, params }) => {
  const name = params.name
  if (!isOwnFile(name, account.id)) throw new HttpError(404, 'Not found.')
  const photo = name.endsWith('.jpg')
  await sendFile(req, res, join(FILES, name), {
    'Content-Type': photo ? 'image/jpeg' : 'application/pdf',
    'Cache-Control': photo ? 'no-store' : 'private, max-age=31536000, immutable',
  })
})

function checkPoints(points) {
  if (!Array.isArray(points) || !points.length) throw new HttpError(400, 'A topic needs at least one point.')
  if (points.length > POINTS_MAX) throw new HttpError(400, `A topic can have up to ${fmt(POINTS_MAX)} points.`)
  const ids = new Set()
  return points.map(p => {
    if (!isObject(p)) throw new HttpError(400, 'A point could not be read.')
    const id = String(p.id || '')
    if (!/^[\w-]{1,40}$/.test(id) || ids.has(id)) throw new HttpError(400, 'A point has a bad id.')
    ids.add(id)
    return {
      id,
      text: String(p.text || '').slice(0, 4000),
      heading: String(p.heading || '').slice(0, 300),
      kind: p.kind === 'whole' ? 'whole' : 'text',
      ...(p.slide != null ? { slide: int(p.slide) } : {}),
      ...(p.image ? { image: String(p.image).slice(0, 300) } : {}),
    }
  })
}

// A new topic is a new star, placed in its subject's region as it is made.
route('POST', '/api/topics', async (req, res, { account }) => {
  const b = await readJson(req)
  const subject = openSubject(b.subjectId, account.id)
  const source = b.sourceId != null ? own('sources', b.sourceId, account.id) : null
  if (source && source.subject_id !== subject.id) throw new HttpError(409, 'That source belongs to another subject.')
  const sourceKind = source ? source.kind : 'keyfacts'
  const name = str(b.name, 120)
  const points = checkPoints(b.points)
  const cap = capFor(account, 1000, 100)
  if (db.get('select count(*) as n from topics where account_id = ?', account.id).n >= cap) {
    throw new HttpError(507, `${account.sample ? 'The sample can' : 'You can'} have up to ${fmt(cap)} topics. Delete one to make room.`)
  }
  const [selection, pointsText] = [JSON.stringify(b.selection ?? null), JSON.stringify(points)]
  roomForRows(account, ROW_BYTES + bytesOf(name, selection, pointsText))
  const r = db.run(`insert into topics (account_id, subject_id, source_id, source_kind, name, selection, points, point_count, created, updated)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, account.id, subject.id, source?.id ?? null, sourceKind, name, selection, pointsText, points.length, now(), now())
  ensureSky(db, account.id)
  send(res, 201, topicOut(db.get('select * from topics where id = ? and account_id = ?', r.lastInsertRowid, account.id), true))
})

// The topic with its star now, its life over the last 60 days, and its sitting to carry on, if one is open (sittings.mjs).
route('GET', '/api/topics/:id', async (req, res, { account, params }) => {
  const t = own('topics', params.id, account.id)
  await study.refresh(account.id)
  const at = now()
  const source = t.source_id ? db.get('select * from sources where id = ? and account_id = ?', t.source_id, account.id) : null
  const subject = subjectsOf(db, account.id, at).find(s => s.id === t.subject_id)
  const h = topicHistory(db, account.id, t.id)
  send(res, 200, {
    topic: topicOut(t, true, h),
    subject,
    source: source ? sourceOut(source) : null,
    keyFacts: t.source_kind === 'keyfacts' ? keyFacts(account.id, t.subject_id) : null,
    star: starState(h.scores, at),
    life: lifeLine(h.scores, at),
    open: openSitting(db, account.id, t.id, at),
  })
})

// The supernova moment has been shown for this star; it shows again only if the star goes supernova again.
route('POST', '/api/topics/:id/nova-seen', (req, res, { account, params }) => {
  const t = own('topics', params.id, account.id)
  db.run('update topics set nova_seen_at = ? where id = ? and account_id = ?', now(), t.id, account.id)
  send(res, 200, { ok: true })
})

// The star is looked up again once the body has arrived: it may have been deleted meanwhile (a 404 then).
route('PUT', '/api/topics/:id', async (req, res, { account, params }) => {
  own('topics', params.id, account.id)
  const b = await readJson(req)
  const t = own('topics', params.id, account.id)
  const name = b.name != null ? str(b.name, 120) : t.name
  const checked = b.points != null ? checkPoints(b.points) : null
  const points = checked ? JSON.stringify(checked) : t.points
  roomForRows(account, bytesOf(name, points) - bytesOf(t.name, t.points))
  db.run('update topics set name = ?, points = ?, point_count = ?, updated = ? where id = ? and account_id = ?',
    name, points, checked ? checked.length : t.point_count, now(), t.id, account.id)
  send(res, 200, topicOut(db.get('select * from topics where id = ? and account_id = ?', t.id, account.id), true))
})

// A star goes with its sittings and rounds, and its rounds' photos with them once nothing of the account names them.
// Tidal's timer, if one of its sittings has it, is stopped first as a finish would stop it (tidal-sync.mjs), while the
// rows that say whose it is are still there. The star is looked up again after that wait: deleted meanwhile (a second
// Delete), its number may be a new star's by now, which stays.
route('DELETE', '/api/topics/:id', async (req, res, { account, params }) => {
  const t = own('topics', params.id, account.id)
  await timer.beforeDelete(t.id, account.id)
  if (db.get('select 1 from topics where id = ? and account_id = ? and created = ?', t.id, account.id, t.created)) {
    const photos = db.all(`select distinct r.photo from rounds r join sittings s on s.id = r.sitting_id
      where s.topic_id = ? and s.account_id = ? and r.photo is not null`, t.id, account.id).map(r => r.photo)
    db.run('delete from topics where id = ? and account_id = ?', t.id, account.id)
    storage.removeUnused(account.id, photos)
  }
  send(res, 200, { ok: true })
})

// What the page sends of a sitting, each checked as it is and never coerced (a null, true or "60" is a 400): its clock,
// whole seconds kept to the finish's 12 hours, and its go until target, a whole percentage from 1 to 100 or 0 for go
// until off (stored as null). The same rule holds on every route that takes them.
const isCount = v => typeof v === 'number' && Number.isInteger(v) && v >= 0
const clockOf = v => {
  if (!isCount(v)) throw new HttpError(400, 'Expected the clock in whole seconds.')
  return Math.min(v, MAX_SECONDS)
}
const goUntilOf = v => {
  if (!isCount(v) || v > 100) throw new HttpError(400, 'Expected a target from 1 to 100, or 0 for none.')
  return v || null
}

// A new sitting, with its go until target (`target`: 1 to 100, or 0 or left out for none; anything else is a 400 and
// starts nothing). It never waits for Tidal: `tidal` is 'pending' while its timer is settled with Tidal in the
// background (tidal-sync.mjs), or 'off' when it can't count in Tidal (a sample account, a subject that isn't Tidal's).
// Its start is its first activity. A sample's sittings take room as its other rows do (a 507 with a sentence once full),
// and a sample keeps up to 1,000 of them; a start refused either way makes nothing.
route('POST', '/api/sittings', async (req, res, { account }) => {
  const b = await readJson(req)
  const target = b.target === undefined ? null : goUntilOf(b.target)
  const t = own('topics', b.topicId, account.id)
  const cap = capFor(account, Infinity, SAMPLE_SITTINGS)
  if (cap < Infinity && db.get('select count(*) as n from sittings where account_id = ?', account.id).n >= cap) {
    throw new HttpError(507, `The sample can keep up to ${fmt(cap)} sittings. Delete a topic to make room.`)
  }
  roomForRows(account, ROW_BYTES)
  const at = now()
  const id = Number(db.run('insert into sittings (account_id, topic_id, started, target, active_at) values (?, ?, ?, ?, ?)',
    account.id, t.id, at, target, at).lastInsertRowid)
  send(res, 201, { id, tidal: timer.start(id, account.id) })
})

// The page says someone is at the sitting: once at its start, then at most once a minute while someone is there (and
// as the page is hidden, rulings R25 and R26). Each keeps the page's clock (`seconds`) and its go until `target` (0 for
// none) when sent, so a sitting opened again carries on from them (sittings.mjs); a finished sitting keeps what it had.
// Either may be left out; a bad one is a 400 and nothing changes. Tidal hears of it at most once a minute. `leaving:
// true` says the page is left inside the app (Back, a link, any other page; never as it is hidden or closed, ruling
// R37): kept with the clock as the sitting's leave, Tidal is asked nothing, and the sitting is not in use for Tidal's
// timer until it is heard from again. `opened: true` says the page has just opened the sitting, as its pings do until
// one is answered: after a leave, that one settles it again as a new start would (R38), while another page's ping only
// clears the leave. Each of the two is true or false; anything else is a 400.
// Always { ok: true, tidal } with how the sitting stands in Tidal now: 'pending', 'counting' or 'off'.
route('POST', '/api/sittings/:id/activity', async (req, res, { account, params }) => {
  const held = own('sittings', params.id, account.id)
  const b = await readJson(req)
  const elapsed = b.seconds === undefined ? undefined : clockOf(b.seconds)
  const target = b.target === undefined ? undefined : goUntilOf(b.target)
  if (b.leaving !== undefined && typeof b.leaving !== 'boolean') throw new HttpError(400, 'Expected leaving to be true or false.')
  if (b.opened !== undefined && typeof b.opened !== 'boolean') throw new HttpError(400, 'Expected opened to be true or false.')
  const leaving = b.leaving === true
  const s = sameSitting(held, account.id)
  const { back } = keepActivity(db, account.id, s.id, now(), { elapsed, target, leaving, opened: b.opened === true })
  send(res, 200, { ok: true, tidal: await timer.activity(s.id, account.id, { leaving, back }) })
})

// A round saved: its marks, and the page's clock at the save (`seconds`, optional), kept as an activity keeps it.
// The sitting and its star are looked up again once the body has arrived: the star may have been deleted meanwhile (a 404).
// A sitting keeps up to 200 rounds, and a sample up to 5,000 in all (a 507 with a sentence; the admin has no cap).
route('POST', '/api/sittings/:id/rounds', async (req, res, { account, params }) => {
  const held = own('sittings', params.id, account.id)
  const b = await readJson(req)
  const s = sameSitting(held, account.id)
  const t = db.get('select points from topics where id = ? and account_id = ?', s.topic_id, account.id)
  if (!t) throw new HttpError(404, 'Not found.')
  if (s.ended != null) throw new HttpError(409, 'This sitting has already ended.')
  if (!account.admin && db.get('select count(*) as n from rounds where sitting_id = ?', s.id).n >= ROUNDS_MAX) {
    throw new HttpError(507, `A sitting can have up to ${ROUNDS_MAX} rounds. Finish this one and start another.`)
  }
  const cap = capFor(account, Infinity, SAMPLE_ROUNDS)
  if (cap < Infinity && db.get('select count(*) as n from rounds r join sittings x on x.id = r.sitting_id where x.account_id = ?', account.id).n >= cap) {
    throw new HttpError(507, `The sample can keep up to ${fmt(cap)} rounds. Delete a topic to make room.`)
  }
  const pointIds = new Set(JSON.parse(t.points).map(p => p.id))
  const kind = ['full', 'missed', 'hints'].includes(b.kind) ? b.kind : null
  const mode = ['typed', 'paper'].includes(b.mode) ? b.mode : null
  if (!kind || !mode) throw new HttpError(400, 'That round could not be read.')
  if (!b.results || typeof b.results !== 'object') throw new HttpError(400, 'The round has no marks.')
  const results = {}
  let got = 0
  for (const [id, v] of Object.entries(b.results)) {
    if (!pointIds.has(id)) continue
    const score = v === 1 || v === 0.5 || v === 0 ? v : 0
    results[id] = score
    got += score
  }
  const total = Object.keys(results).length
  if (!total) throw new HttpError(400, 'No points were marked.')
  if (kind !== 'missed' && total !== pointIds.size) throw new HttpError(400, 'A full or hint round marks every point.')
  const photo = b.photo ? String(b.photo) : null
  if (photo && !isOwnFile(photo, account.id, '.jpg')) throw new HttpError(400, 'That photo could not be found.')
  const elapsed = b.seconds === undefined ? undefined : clockOf(b.seconds)
  const attempt = String(b.attempt || '').slice(0, 100_000)
  const marks = JSON.stringify(results)
  roomForRows(account, ROW_BYTES + bytesOf(attempt, marks))
  const n = (db.get('select max(n) as n from rounds where sitting_id = ?', s.id).n || 0) + 1
  db.run(`insert into rounds (sitting_id, n, kind, mode, attempt, photo, results, got, total, created) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    s.id, n, kind, mode, attempt, photo, marks, got, total, now())
  db.run('update topics set updated = ? where id = ? and account_id = ?', now(), s.topic_id, account.id)
  keepActivity(db, account.id, s.id, now(), { elapsed })
  send(res, 201, { n, got, total })
})

// Finishing a sitting says what it did to the star (before and after, healed, first light), which star needs him next,
// and whether its time counted in Tidal ('counted' or 'off', from what Tidal said last). The first finish stands: it is
// saved before anything else, and the answer never waits for Tidal. Behind it, Tidal's timer is stopped if it is still
// Blank's own timer on the star's subject and this sitting has it (tidal-sync.mjs, the guarded stop). Finishing again (a
// double tap, a retry) gets the same answer and changes nothing, but tries a stop that failed again. It takes the
// page's clock at the finish (`seconds`), checked as an activity's: a bad or missing one is a 400 and finishes nothing.
route('POST', '/api/sittings/:id/end', async (req, res, { account, params }) => {
  const held = own('sittings', params.id, account.id)
  const b = await readJson(req)
  const seconds = clockOf(b.seconds)
  // Its star may have been deleted (and the sitting with it) while the body was read.
  const s = sameSitting(held, account.id)
  const first = db.run('update sittings set ended = ?, seconds = ? where id = ? and account_id = ? and started = ? and ended is null',
    now(), seconds, s.id, account.id, s.started).changes > 0
  const tidal = timer.finish(s.id, account.id, first).word
  const done = db.get('select ended, seconds from sittings where id = ? and account_id = ? and started = ?', s.id, account.id, s.started)
  const h = topicHistory(db, account.id, s.topic_id)
  const score = h.scores[h.sittings.findIndex(x => x.id === s.id)] // read at the stored end, so a repeat finish matches the first
  const { before, after, healed, firstLight } = sittingEffect(h.scores, score)
  // A star that goes supernova at its own sitting's end was seen to by him then: Tonight doesn't play the moment for it.
  if (first && after.stage === 'nova') {
    db.run('update topics set nova_seen_at = max(coalesce(nova_seen_at, 0), ?) where id = ? and account_id = ?', after.novaAt, s.topic_id, account.id)
  }
  const rounds = (h.bySitting.get(s.id) || []).map(r => ({ n: r.n, kind: r.kind, mode: r.mode, got: r.got, total: r.total }))
  const next = mostUrgent(accountTopics(db, account.id, now()).filter(x => x.id !== s.topic_id))[0]
  send(res, 200, { before, after, healed, firstLight, seconds: done.seconds, rounds, next: next ? skyStar(next) : null, tidal })
})

// Missed points become GetFlashed cards. In the preview they are kept here; live, they go to GetFlashed's internal endpoint.
route('POST', '/api/cards', async (req, res, { account }) => {
  const b = await readJson(req)
  const subject = own('subjects', b.subjectId, account.id)
  if (!Array.isArray(b.cards) || !b.cards.length) throw new HttpError(400, 'There are no cards to send.')
  if (b.cards.length > CARDS_AT_ONCE) throw new HttpError(400, `Up to ${CARDS_AT_ONCE} cards can be sent at once.`)
  if (!b.cards.every(isObject)) throw new HttpError(400, 'A card could not be read.')
  const cards = b.cards.map(c => ({ front: str(c.front, 1000), back: str(c.back, 4000) }))
  const cap = capFor(account, 5000, 200)
  if (db.get('select count(*) as n from cards where account_id = ?', account.id).n + cards.length > cap) {
    throw new HttpError(507, account.sample ? `The sample can keep up to ${fmt(cap)} cards, and these would go past that.`
      : `Blank can keep up to ${fmt(cap)} cards for you, and these would go past that.`)
  }
  roomForRows(account, cards.length * ROW_BYTES + bytesOf(...cards.flatMap(c => [c.front, c.back])))
  db.tx(() => {
    for (const c of cards) db.run('insert into cards (account_id, subject_id, front, back, created) values (?, ?, ?, ?, ?)', account.id, subject.id, c.front, c.back, now())
  })
  send(res, 201, { sent: cards.length, deck: subject.code })
})

// ---------- static page ----------

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
  '.json': 'application/json', '.wasm': 'application/wasm', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream',
}

const INDEX = join(DIST, 'index.html')
const BAD_ADDRESS = 'That address could not be read.'

// The built page: a file of the build when the address names one, otherwise index.html, whose router shows the page.
// An address that can't be decoded or holds a NUL is a 400, and one that reaches out of the build folder (`..` written
// %2F, or a folder beside it whose name starts the same) is a 404, as Notes does. No /api address ever gets the page:
// one the API didn't take (/api itself, or a slash written %2F) is not found.
async function serveStatic(req, res, pathname) {
  let wanted
  try { wanted = decodeURIComponent(pathname) } catch { throw new HttpError(400, BAD_ADDRESS) }
  if (wanted.includes('\0')) throw new HttpError(400, BAD_ADDRESS)
  if (wanted === '/api' || wanted.startsWith('/api/')) throw new HttpError(404, 'Not found.')
  let file = resolve(join(DIST, wanted))
  if (file !== DIST && !file.startsWith(DIST + sep)) throw new HttpError(404, 'Not found.')
  if (!(await stat(file).catch(() => null))?.isFile()) file = INDEX
  // Only a file the build named by its contents is kept for good; the page itself is always asked for again.
  const hashed = file !== INDEX && pathname.startsWith('/assets/')
  try {
    await sendFile(req, res, file, {
      'Content-Type': TYPES[extname(file)] || 'application/octet-stream',
      'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
  } catch (e) {
    if (file === INDEX && e instanceof HttpError && e.status === 404) throw new HttpError(503, 'Blank has not been built yet.')
    throw e
  }
}

const SECURITY = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
  // For browsers too old for frame-ancestors.
  'X-Frame-Options': 'DENY',
}
// Over HTTPS, the browser is told to come back only over HTTPS for a year, so no request of its ever reaches Blank in
// the clear, where the cookies' __Host- names (ruling R12) can't be used.
const HSTS = 'max-age=31536000'

// A change (POST, PUT, PATCH, DELETE) must come from this site: from a page on another, a browser sends its Origin or
// marks it with Sec-Fetch-Site, so a cross-site form or fetch can't carry the session into a change. Reads are guarded
// by SameSite=Lax cookies and no-store replies.
const crossSite = req => !sameOrigin(req) || (req.headers['sec-fetch-site'] !== undefined && req.headers['sec-fetch-site'] !== 'same-origin')

/** The route's account: signed in, and approved. A waiting account has /api/me and nothing else. */
function approved(req, res) {
  const who = sessionFor(req, res, accounts)
  if (!who) throw new HttpError(401, 'Sign in first.')
  if (who.account.status === 'pending') throw new HttpError(403, 'Your account is waiting for approval.')
  if (who.account.status !== 'approved') throw new HttpError(401, 'Sign in first.')
  return { id: who.account.id, sample: Boolean(who.account.sample), admin: !who.account.sample && who.account.tidal_id === config.adminId }
}

async function handle(req, res, url) {
  // The two steps of signing in, GET only; nothing else lives under /auth.
  if (url.pathname.startsWith('/auth/')) {
    if (url.pathname !== '/auth/start' && url.pathname !== '/auth/callback') throw new HttpError(404, 'Not found.')
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET')
      throw new HttpError(405, 'Method not allowed.')
    }
    return url.pathname === '/auth/start' ? authStart(req, res, authContext) : authCallback(req, res, authContext)
  }
  if (!url.pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed.')
    return serveStatic(req, res, url.pathname)
  }
  if (req.method !== 'GET' && req.method !== 'HEAD' && crossSite(req)) throw new HttpError(403, 'Cross-site request refused.')
  for (const r of routes) {
    if (r.method !== req.method) continue
    const m = url.pathname.match(r.re)
    if (!m) continue
    const account = r.auth ? approved(req, res) : null
    // Every change but a removal waits for room on the disk (ruling R30); the admin's never does.
    if (r.room && (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH')) {
      const refused = storage.roomForChanges(Boolean(account?.admin))
      if (refused) throw new HttpError(507, refused)
    }
    let params
    try { params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) } catch {
      throw new HttpError(404, 'Not found.')
    }
    return await r.handler(req, res, { account, params, url })
  }
  throw new HttpError(404, 'Not found.')
}

const server = createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v)
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', HSTS)
  try {
    await handle(req, res, new URL(req.url, 'http://local'))
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500
    if (status === 500) console.error(e)
    if (!res.headersSent) send(res, status, { error: status === 500 ? 'Something went wrong.' : e.message })
    else res.end()
  }
})

if (process.env.BLANK_INSECURE_COOKIE) console.warn('BLANK_INSECURE_COOKIE is no longer used: cookies are Secure whenever the request came over HTTPS.')
if (!config.tidalUrl || !config.tidalPublicUrl || !config.appKey) {
  console.warn('Tidal is not set up (TIDAL_URL, TIDAL_PUBLIC_URL and TIDAL_APP_KEY), so nobody can sign in.')
}

// Tidal's list of deleted accounts, the sample accounts that have had their day, the sittings left with no activity for
// 12 hours, and the uploads nothing names a day on: a minute after the start, then hourly.
if (config.tidalUrl && config.appKey) startDeletedSweep({ client, accounts, adminId: config.adminId })
startSampleSweep({ accounts })
startIdleSweep({ db, timer })
repeat(() => storage.removeUnnamed(now()), 60_000, 60 * 60_000, 'A sweep of unused files')

server.listen(config.port, config.host, () => console.log(`blank on http://${config.host}:${config.port}${PREVIEW ? ' (preview)' : ''}`))
