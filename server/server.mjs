// Blank's server: JSON API, uploads, signing in through Tidal and the built page. No packages, only Node's built-ins.
// The settings are listed in README.md and read by config.mjs; signing in is auth.mjs, accounts and sessions accounts.mjs,
// subjects, exams and the timer from Tidal tidal-sync.mjs, what visitors see preview.mjs, room for files storage.mjs, and
// missed points as cards cards.mjs.
import { createServer } from 'node:http'
import { createWriteStream, existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { join, extname, resolve, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { readConfig } from './config.mjs'
import { openDb } from './db.mjs'
import { LOOPBACK, addressOf, bodyOf, inFlight, isHttps, rateKey, rateLimit, sameOrigin, takeAll } from './http.mjs'
import { tidalClient } from './tidal-client.mjs'
import { openAccounts, isOwnFile, newFileName, pictureFileName } from './accounts.mjs'
import { openFlowKey, flowCookie, authStart, authCallback, sessionFor, sessionToken, sessionCookie, clearSessionCookie, googleOffer, within } from './auth.mjs'
import { startDeletedSweep, startSampleSweep } from './deleted.mjs'
import { repeat } from './repeat.mjs'
import { openStudySync, openSittingTimer } from './tidal-sync.mjs'
import { previewData, previewCache } from './preview.mjs'
import { ROW_BYTES, openStorage } from './storage.mjs'
import { lastTested, mostMissed, sittingSummary, todayLabel, nextExam, nextToDo, brightFigures, weekFigures, novaUnseen } from './stats.mjs'
import { starState, sittingEffect, lifeLine } from './stars.mjs'
import { ensureSky, subjectsOf, examsOf, roundsWritten, topicHistory, accountTopics, skyStar } from './sky-data.mjs'
import { seedSample, addSampleSubject } from './seed.mjs'
import { MAX_SECONDS, keepActivity, openSitting, latestOpenSitting, startIdleSweep } from './sittings.mjs'
import { BACK_MAX, FRONT_MAX, cardLines, cardsFrom, cardsPrompt, cutCards } from './cards.mjs'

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
const MAX_SAMPLE_JSON = 1024 * 1024
// How long a JSON body may take to arrive.
const BODY_MS = 60_000
// The most sample accounts there may be at once: anyone can press the button. Each is about 80 kB of rows and may grow to
// its room (10 MB unless set), so all of them together stay within about 1 GB.
const SAMPLE_MAX = 100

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
// are made in an hour. That bounds the harm, not stops it: someone who keeps at it can still keep the sample busy for
// others. Coming back from Tidal is limited as starting is, so nobody can have Blank ask Tidal about made-up codes for ever.
const startLimit = rateLimit({ windowMs: 15 * 60_000, max: 30 })
const callbackLimit = rateLimit({ windowMs: 15 * 60_000, max: 30 })
const sampleLimit = rateLimit({ windowMs: 15 * 60_000, max: 5 })
const samplesAll = rateLimit({ windowMs: 60 * 60_000, max: 60 })
const authContext = { config, flow, limit: startLimit, callbackLimit, client, accounts }
// One process answers everyone, so nobody may have too much of it at a time. An account may have AT_ONCE requests being
// answered, a sample SAMPLE_AT_ONCE and all the samples together SAMPLES_AT_ONCE, a place kept until the reply is over (one
// nobody reads counts too); and a visitor's samples may make 300 requests in 5 minutes. Files are left out: a page may
// show many pictures at once, and they stream from the disk. A visitor on this machine (or behind a proxy that doesn't say
// who is asking) has no such count, since they would all be one.
const AT_ONCE = 16
const SAMPLE_AT_ONCE = 6
const SAMPLES_AT_ONCE = 24
const places = inFlight()
const sampleUse = rateLimit({ windowMs: 5 * 60_000, max: 300 })
const googleOffered = googleOffer({ client, enabled: Boolean(config.tidalUrl) })

/** A refusal: its status and its sentence, and `extra` fields sent beside the sentence ({ sent } for cards part-sent). */
class HttpError extends Error {
  constructor(status, message, extra = null) { super(message); this.status = status; this.extra = extra }
}

const now = () => Date.now()

// ---------- helpers ----------

// The requests whose account is a sample's: their bodies may be MAX_SAMPLE_JSON long.
const fromSample = new WeakSet()

async function readBody(req) {
  try { return await bodyOf(req, { limit: fromSample.has(req) ? MAX_SAMPLE_JSON : MAX_JSON, ms: BODY_MS }) } catch (e) {
    throw e.status ? new HttpError(e.status, e.message) : e
  }
}

/** Takes the account's place among the requests being answered until the reply is over, or refuses (429). */
function takePlace(req, res, account) {
  const busy = () => new HttpError(429, 'That is a lot at once. Try again in a moment.')
  if (account.sample) {
    const from = addressOf(req)
    if (!LOOPBACK.has(from) && !sampleUse.take(rateKey(from, 56), now())) throw busy()
  }
  const mine = places.enter(account.id, account.sample ? SAMPLE_AT_ONCE : AT_ONCE)
  if (!mine) throw busy()
  const all = account.sample ? places.enter('samples', SAMPLES_AT_ONCE) : () => {}
  if (!all) {
    mine()
    throw busy()
  }
  res.once('close', () => {
    mine()
    all()
  })
}

/** A request's JSON body, which is always an object (an empty body is an empty one): null, a list or a bare value is a
 * 400, so a route can read its fields without checking first. */
async function readJson(req) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'Expected JSON.')
  let body
  try { body = JSON.parse((await readBody(req)).toString('utf8') || '{}') } catch (e) {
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
const COUNTED = { pdf: 'slides', note: 'blocks' }
const itemsIn = (kind, content) => (Array.isArray(content[COUNTED[kind]]) ? content[COUNTED[kind]].length : 0)

/** A source as the pages read it; `full` with its content. Without, its count is the kept one (item_count), so a list
 * never parses every source: its row needs no content then. */
function sourceOut(s, full = true) {
  const content = full ? JSON.parse(s.content) : null
  const meta = { [COUNTED[s.kind] ?? 'blocks']: full ? itemsIn(s.kind, content) : s.item_count ?? 0 }
  // A note copied from Notes says so (origin 'notes'): it can be refreshed from Notes, not edited here.
  return {
    id: s.id, subjectId: s.subject_id, kind: s.kind, title: s.title, updated: s.updated, meta,
    ...(s.notes_id ? { origin: 'notes' } : {}), ...(full ? { content } : {}),
  }
}

// What an account may keep, a sample less; the admin has no caps. Each refusal says how to make room.
const fmt = n => n.toLocaleString('en-GB')
const capFor = (account, user, sample) => (account.admin ? Infinity : account.sample ? sample : user)
const ROUNDS_MAX = 200
// A sample's sittings and rounds, by count; other accounts have no cap on either.
const SAMPLE_SITTINGS = 1000
const SAMPLE_ROUNDS = 5000
const POINTS_MAX = 2000
// A point's heading, and a key fact's, is kept to this many characters.
const HEADING_MAX = 300
const CARDS_AT_ONCE = 200
const TOPICS_AT_ONCE = 100
// A sample's cards are kept here, up to this many; everyone else's go to GetFlashed through Tidal.
const SAMPLE_CARDS = 200
const bytesOf = (...texts) => texts.reduce((n, t) => n + Buffer.byteLength(t), 0)

/** Refuses (507) `bytes` more in a sample's rows when they would go past its room (storage.mjs roomForRows): a new row
 * counts ROW_BYTES besides its text. */
function roomForRows(account, bytes) {
  const refused = storage.roomForRows(account, bytes)
  if (refused) throw new HttpError(507, refused)
}

/** A round as the pages show it (type RoundSummary). */
const roundOut = r => ({ n: r.n, kind: r.kind, mode: r.mode, got: r.got, total: r.total })
/** A sitting as its row on the topic's page has it (type Sitting). One left open too long to carry on, which the hourly
 * sweep hasn't finished yet, has the clock it was left with. */
const sittingOut = (s, rounds) => ({
  id: s.id, started: s.started, seconds: s.ended == null ? s.elapsed : s.seconds, target: s.target, ...sittingSummary(s, rounds), rounds: rounds.map(roundOut),
})

function topicOut(t, withHistory = false, h = topicHistory(db, t.account_id, t.id)) {
  const points = JSON.parse(t.points)
  const base = {
    id: t.id, subjectId: t.subject_id, sourceId: t.source_id, sourceKind: t.source_kind, name: t.name,
    selection: JSON.parse(t.selection), pointCount: points.length, updated: t.updated,
    lastTested: lastTested(h.rounds),
  }
  if (!withHistory) return base
  return {
    ...base,
    points,
    mostMissed: mostMissed(points, h.rounds),
    sittings: h.sittings.filter(s => h.bySitting.has(s.id)).reverse().map(s => sittingOut(s, h.bySitting.get(s.id))),
  }
}

// Key facts are marked inside notes; a subject's key facts are every marked block in its notes (not the old copy of a note
// kept for its topics: retired). Only notes with a mark are read, and a picture is a file's address, not its bytes. A
// heading goes with every fact under it, so it is cut as a point's is; and the list stops one past what a topic can hold,
// which is enough for New topic to say there are too many.
function keyFacts(accountId, subjectId) {
  const facts = []
  for (const s of db.all(`select * from sources where account_id = ? and subject_id = ? and kind = 'note' and retired = 0
    and instr(content, '"keyFact":true') > 0 order by title`, accountId, subjectId)) {
    const { blocks = [] } = JSON.parse(s.content)
    let heading = s.title
    for (const [i, b] of blocks.entries()) {
      if (b.type === 'heading') heading = b.text.slice(0, HEADING_MAX)
      if (b.keyFact) facts.push({ key: `${s.id}:${i}`, text: b.text || '', image: b.src || null, note: s.title, heading })
      if (facts.length > POINTS_MAX) return facts
    }
  }
  return facts
}

// ---------- routes ----------

const routes = []
// opts.auth: false for a route anyone may use. opts.room: false for a change that needs no room on the disk (signing
// out) or asks for its own (an upload). opts.place: false for one that takes no place among those being answered (a file).
const route = (method, pattern, handler, opts = {}) => {
  const keys = []
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)' }) + '$')
  routes.push({ method, re, keys, handler, auth: opts.auth !== false, room: opts.room !== false, place: opts.place !== false })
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
  // A sample account is never linked to Tidal, so its week says nothing about Tidal (null).
  if (account.sample) week.inTidal = null
  send(res, 200, {
    subjects, stars, today: todayLabel(at), nextExam: nextExam(examsOf(db, account.id), at), bright: brightFigures(stars),
    week, healed, novaUnseen: novaUnseen(topics, at), open: latestOpenSitting(db, account.id, at),
  })
})

// A subject added in New topic: its name with its spaces gathered, at most SUBJECT_NAME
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

// What New topic starts from: the account's sources and subjects, and the names its topics have.
route('GET', '/api/sources', async (req, res, { account }) => {
  await study.refresh(account.id)
  const rows = db.all('select id, subject_id, kind, title, updated, item_count, notes_id from sources where account_id = ? and retired = 0 order by updated desc', account.id)
  const topics = db.all('select subject_id as subjectId, name from topics where account_id = ? order by id', account.id)
  send(res, 200, { sources: rows.map(s => sourceOut(s, false)), subjects: subjectsOf(db, account.id, now()), topics })
})

route('GET', '/api/sources/:id', (req, res, { account, params }) => send(res, 200, sourceOut(own('sources', params.id, account.id))))

// A note's lines (the user writes notes in Blank): at most NOTE_LINES, each a heading, a
// paragraph or a point of at most NOTE_LINE characters, kept with only its words, level or depth and key fact mark. A note
// copied from Notes may hold pictures too: at most NOTE_PICTURES, each a PNG,
// JPEG, GIF or WebP sent as a data: address (never an address elsewhere), with a caption of at most PICTURE_CAPTION
// characters. A picture is kept as one of the account's files, named by its bytes (keepPictures), and the note keeps the
// file's address (/api/files/<name>), as do points made from it: so no picture's bytes travel with a note's or a topic's
// rows, the same picture is kept once, and a point shows the picture it was made from whatever later happens to the note
// (the file stays while any row names it, storage.mjs). Its bytes count against the account's room for files.
const NOTE_LINES = 2000
const NOTE_LINE = 4000
const NOTE_PICTURES = 40
const PICTURE_CAPTION = 300
const NOTE_TYPES = new Set(['heading', 'para', 'bullet', 'image'])
const PICTURE_SRC = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/
// A picture kept already: one of the account's files of a picture's kind.
const KEPT_PICTURE = /^\/api\/files\/(\d+-[a-f0-9]{24}\.(?:png|jpg|gif|webp))$/
const KEPT_PICTURES = /\/api\/files\/(\d+-[a-f0-9]{24}\.(?:png|jpg|gif|webp))/g
const isKeptPicture = (src, accountId) => KEPT_PICTURE.test(src) && isOwnFile(KEPT_PICTURE.exec(src)[1], accountId)
// Each kind's file name ending and first bytes, so a picture is what it says it is.
const PICTURE_KINDS = {
  png: { ext: '.png', magic: [0x89, 0x50, 0x4e, 0x47] },
  jpeg: { ext: '.jpg', magic: [0xff, 0xd8, 0xff] },
  gif: { ext: '.gif', magic: [0x47, 0x49, 0x46, 0x38] },
  webp: { ext: '.webp', magic: [0x52, 0x49, 0x46, 0x46] },
}
const inRange = (v, low, high, fallback) => (Number.isInteger(v) && v >= low && v <= high ? v : fallback)
function noteBlock(b, accountId) {
  if (b.type === 'image') {
    if (typeof b.src !== 'string' || !(PICTURE_SRC.test(b.src) || isKeptPicture(b.src, accountId))) throw new HttpError(400, 'That note could not be read.')
    if (b.caption != null && typeof b.caption !== 'string') throw new HttpError(400, 'That note could not be read.')
    if (b.caption?.length > PICTURE_CAPTION) throw new HttpError(400, `A picture's caption can be up to ${PICTURE_CAPTION} characters.`)
    const out = { type: 'image', src: b.src, ...(b.caption ? { caption: b.caption } : {}) }
    return b.keyFact === true ? { ...out, keyFact: true } : out
  }
  if (!NOTE_TYPES.has(b.type) || typeof b.text !== 'string') throw new HttpError(400, 'That note could not be read.')
  if (b.text.length > NOTE_LINE) throw new HttpError(400, `A line in a note can be up to ${fmt(NOTE_LINE)} characters.`)
  const out = b.type === 'heading' ? { type: b.type, level: inRange(b.level, 1, 6, 1), text: b.text }
    : b.type === 'bullet' ? { type: b.type, depth: inRange(b.depth, 0, 6, 0), text: b.text }
      : { type: b.type, text: b.text }
  return b.keyFact === true ? { ...out, keyFact: true } : out
}

/** A note's blocks as they are kept: each checked (a 400 with a sentence for the first that isn't right). */
function noteBlocks(blocks, accountId) {
  if (!Array.isArray(blocks) || !blocks.every(isObject)) throw new HttpError(400, 'That note could not be read.')
  if (blocks.length > NOTE_LINES) throw new HttpError(400, `A note can hold up to ${fmt(NOTE_LINES)} lines.`)
  const out = blocks.map(b => noteBlock(b, accountId))
  if (out.filter(b => b.type === 'image').length > NOTE_PICTURES) throw new HttpError(400, `A note can hold up to ${NOTE_PICTURES} pictures.`)
  return out
}

/**
 * A note's blocks as Notes sent them, through Tidal, made fit to keep rather than refused: a block Blank can't read (a
 * picture of another kind, a line of no known type) is left out, a line past NOTE_LINE characters or a caption past
 * PICTURE_CAPTION is cut, and pictures past NOTE_PICTURES and lines past NOTE_LINES are left out. Notes keeps to the
 * same caps, so this only matters if it ever doesn't.
 */
function notesBlocks(blocks, accountId) {
  const out = []
  let pictures = 0
  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (out.length >= NOTE_LINES) break
    if (!isObject(b)) continue
    // A picture from Notes is its bytes, never an address.
    if (b.type === 'image' && !(typeof b.src === 'string' && b.src.startsWith('data:'))) continue
    const cut = b.type === 'image'
      ? { ...b, caption: typeof b.caption === 'string' ? b.caption.slice(0, PICTURE_CAPTION) : undefined }
      : { ...b, text: typeof b.text === 'string' ? b.text.slice(0, NOTE_LINE) : b.text }
    let block
    try { block = noteBlock(cut, accountId) } catch { continue }
    if (block.type === 'image' && ++pictures > NOTE_PICTURES) continue
    out.push(block)
  }
  return out
}

/** A data: address's picture, { bytes, ext }, or null when its bytes are not the kind it says. */
function pictureOf(src) {
  const kind = PICTURE_KINDS[PICTURE_SRC.exec(src)?.[1]]
  if (!kind) return null
  const bytes = Buffer.from(src.slice(src.indexOf(',') + 1), 'base64')
  if (bytes.length < 12 || !kind.magic.every((x, i) => bytes[i] === x)) return null
  if (kind.ext === '.webp' && bytes.subarray(8, 12).toString('latin1') !== 'WEBP') return null
  return { bytes, ext: kind.ext }
}

/**
 * The note's blocks with each picture sent as a data: address kept as one of the account's files (named by its bytes, so
 * one already kept is not written again) and named by its address. The new files' bytes must fit the account's room for
 * files (a 507 with its sentence). A picture whose bytes are not its kind is a 400, or left out when `lenient` (a note
 * from Notes). Written before the row that names them: a file no row names is swept a day later (storage.mjs).
 */
function keepPictures(accountId, blocks, lenient = false) {
  const fresh = new Map()
  const out = []
  for (const b of blocks) {
    if (b.type !== 'image' || !b.src.startsWith('data:')) { out.push(b); continue }
    const picture = pictureOf(b.src)
    if (!picture) {
      if (lenient) continue
      throw new HttpError(400, 'That note could not be read.')
    }
    const name = pictureFileName(accountId, picture.bytes, picture.ext)
    if (!fresh.has(name) && !existsSync(join(FILES, name))) fresh.set(name, picture.bytes)
    out.push({ ...b, src: `/api/files/${name}` })
  }
  if (fresh.size) {
    const room = storage.reserve(accounts.get(accountId), [...fresh.values()].reduce((n, bytes) => n + bytes.length, 0))
    if (room.refused) throw new HttpError(room.status, room.refused)
    try {
      for (const [name, bytes] of fresh) {
        const path = join(FILES, name)
        writeFileSync(`${path}.part`, bytes, { mode: 0o600 })
        renameSync(`${path}.part`, path)
      }
    } finally {
      room.release()
    }
  }
  return out
}

/** The account's files a source's content names: a PDF's file, a note's pictures. */
function filesIn(kind, content) {
  if (kind === 'pdf') {
    const file = JSON.parse(content).file
    return typeof file === 'string' ? [file] : []
  }
  return [...content.matchAll(KEPT_PICTURES)].map(m => m[1])
}

/**
 * Puts new content in a source (`text`, its JSON), for its title `title`. While topics are made from it, the source as it
 * was stays for them (retired: in no list, gone with its last topic) and the new content is a new source in its place, so
 * a topic always shows what it was made from. Otherwise it changes in place, and files only the old content named go.
 * Returns the row now listed.
 */
function replaceSource(account, s, title, text, itemCount) {
  const used = db.get('select count(*) as n from topics where source_id = ? and account_id = ?', s.id, account.id).n
  // What its topics were made from unchanged (a Save with nothing changed, or a refresh where only Notes' updatedAt
  // moved): the row changes in place, so no new copy and no new id.
  if (used && !sameBlocks(s.content, text)) {
    roomForRows(account, ROW_BYTES + bytesOf(title, text))
    let id
    db.tx(() => {
      db.run('update sources set retired = 1 where id = ? and account_id = ?', s.id, account.id)
      id = db.run(`insert into sources (account_id, subject_id, kind, title, content, item_count, notes_id, created, updated)
        values (?, ?, ?, ?, ?, ?, ?, ?, ?)`, account.id, s.subject_id, s.kind, title, text, itemCount, s.notes_id, s.created, now()).lastInsertRowid
    })
    return db.get('select * from sources where id = ? and account_id = ?', id, account.id)
  }
  roomForRows(account, bytesOf(title, text) - bytesOf(s.title, s.content))
  db.run('update sources set title = ?, content = ?, item_count = ?, updated = ? where id = ? and account_id = ?',
    title, text, itemCount, now(), s.id, account.id)
  storage.removeUnused(account.id, filesIn(s.kind, s.content))
  return db.get('select * from sources where id = ? and account_id = ?', s.id, account.id)
}

/** Whether two contents hold the same blocks (a note's), or are the same text (anything else). */
function sameBlocks(before, after) {
  if (before === after) return true
  try {
    const a = JSON.parse(before)?.blocks, b = JSON.parse(after)?.blocks
    return Array.isArray(a) && Array.isArray(b) && JSON.stringify(a) === JSON.stringify(b)
  } catch { return false }
}

/** A source of the account that is listed (not an old copy kept for its topics), or a 404. */
function listedSource(id, accountId) {
  const s = own('sources', id, accountId)
  if (s.retired) throw new HttpError(404, 'Not found.')
  return s
}

/** An old copy of a source kept for its topics goes once its last topic has, with the files only it named. */
function dropRetired(accountId, id) {
  const s = db.get('select * from sources where id = ? and account_id = ? and retired = 1', id, accountId)
  if (!s || db.get('select 1 from topics where source_id = ? and account_id = ? limit 1', s.id, accountId)) return
  db.run('delete from sources where id = ? and account_id = ?', s.id, accountId)
  storage.removeUnused(accountId, filesIn(s.kind, s.content))
}

// A PDF source names one of the account's own uploads, so its pages can be served to the account that made it.
function checkSourceContent(kind, content, accountId) {
  if (!content || typeof content !== 'object') throw new HttpError(400, 'The source has no content.')
  if (kind === 'pdf') {
    if (!isOwnFile(content.file, accountId, '.pdf')) throw new HttpError(400, 'That file could not be found.')
    if (!Array.isArray(content.slides) || content.slides.length > 600) throw new HttpError(400, 'Those slides could not be read.')
  } else if (kind === 'note') {
    // Only Blank itself marks a note as copied from Notes (the routes under /api/notes): an origin sent with it is not kept.
    // Its pictures are kept as files here, once the whole note has been checked.
    return { blocks: keepPictures(accountId, noteBlocks(content.blocks, accountId)) }
  } else throw new HttpError(400, 'That kind of source is unknown.')
  return content
}

// How many sources the account has listed (old copies kept for topics are not).
const listedCount = accountId => db.get('select count(*) as n from sources where account_id = ? and retired = 0', accountId).n

route('POST', '/api/sources', async (req, res, { account }) => {
  const b = await readJson(req)
  const subject = openSubject(b.subjectId, account.id)
  const kind = String(b.kind)
  const title = str(b.title)
  const cap = capFor(account, 500, 50)
  if (listedCount(account.id) >= cap) {
    throw new HttpError(507, `${account.sample ? 'The sample can' : 'You can'} keep up to ${fmt(cap)} PDFs and notes. Remove a PDF to make room.`)
  }
  const content = checkSourceContent(kind, b.content, account.id)
  const text = JSON.stringify(content)
  roomForRows(account, ROW_BYTES + bytesOf(title, text))
  const r = db.run('insert into sources (account_id, subject_id, kind, title, content, item_count, created, updated) values (?, ?, ?, ?, ?, ?, ?, ?)',
    account.id, subject.id, kind, title, text, itemsIn(kind, content), now(), now())
  send(res, 201, sourceOut(db.get('select * from sources where id = ? and account_id = ?', r.lastInsertRowid, account.id)))
})

// The source is looked up again once the body has arrived: it may have been removed meanwhile (a 404 then). New content
// for a source topics are made from leaves them the old one (replaceSource), so the answer may be a new source.
route('PUT', '/api/sources/:id', async (req, res, { account, params }) => {
  listedSource(params.id, account.id)
  const b = await readJson(req)
  const s = listedSource(params.id, account.id)
  if (s.notes_id && b.content != null) throw new HttpError(409, NOTES_ONLY)
  const title = b.title != null ? str(b.title) : s.title
  if (b.content == null) {
    roomForRows(account, bytesOf(title) - bytesOf(s.title))
    db.run('update sources set title = ?, updated = ? where id = ? and account_id = ?', title, now(), s.id, account.id)
    return send(res, 200, sourceOut(db.get('select * from sources where id = ? and account_id = ?', s.id, account.id)))
  }
  const checked = checkSourceContent(s.kind, b.content, account.id)
  send(res, 200, sourceOut(replaceSource(account, s, title, JSON.stringify(checked), itemsIn(s.kind, checked))))
})

// A source goes once no star is made from it, and its PDF or its pictures with it once nothing of the account names
// those files. A note in use says which topics use it (the first three by name).
route('DELETE', '/api/sources/:id', (req, res, { account, params }) => {
  const s = listedSource(params.id, account.id)
  const stars = db.get('select count(*) as n from topics where source_id = ? and account_id = ?', s.id, account.id).n
  if (stars && s.kind === 'note') {
    const names = db.all('select name from topics where source_id = ? and account_id = ? order by name limit 3', s.id, account.id).map(t => t.name)
    const more = stars - names.length
    const listed = more ? `${names.join(', ')} and ${more} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
    throw new HttpError(409, `This note is used by ${stars} ${stars === 1 ? 'topic' : 'topics'}: ${listed}. Delete ${stars === 1 ? 'that topic' : 'those topics'} first to remove the note.`)
  }
  if (stars) throw new HttpError(409, `This PDF is used by ${stars} ${stars === 1 ? 'topic' : 'topics'}.`)
  db.run('delete from sources where id = ? and account_id = ?', s.id, account.id)
  storage.removeUnused(account.id, filesIn(s.kind, s.content))
  send(res, 200, { ok: true })
})

// ---------- notes from Notes, through Tidal ----------
// Blank never asks Notes or GetFlashed itself: it asks Tidal, and Tidal asks the app. A sample account is never linked to Tidal, so it has none of this; a Tidal account's grant is sent with each
// call. What Tidal sends is checked like anything a browser sends. Only Tidal saying the grant has ended signs anyone out.

const NOTES_SAMPLE = 'Sign in with Tidal to use your notes from Notes.'
const NOTES_ONLY = "A note from Notes can't be edited in Blank. Refresh it from Notes instead."
const TIDAL_DOWN = "Tidal can't be reached right now. Try again in a minute."
const NOTES_ODD = "Notes sent something Blank couldn't read. Try again in a minute."
const NOTE_GONE = "That note isn't in Notes any more. It may have been deleted or moved to the bin."
const NO_DECK = 'This subject has no GetFlashed deck yet. Open GetFlashed once so Tidal can make one, then send again.'
const NO_DECK_FOUND = "GetFlashed couldn't find this subject's deck. Open GetFlashed once so Tidal can link one, then send again."
const SUBJECT_GONE = 'That subject was removed in Tidal.'
const FLASHCARDS_DOWN = 'GetFlashed could not be reached. Try again in a minute.'
const FLASHCARDS_ODD = "GetFlashed couldn't take the cards just now. Try again in a minute."
// What Tidal takes in one call (its relay route's own cap).
const CARDS_A_CALL = 50
const NOTES_LISTED = 2000
const NOTE_ID = /^[\w.:-]{1,200}$/

/**
 * Asks Tidal for the account with its grant (`ask(grant)`), and gives back the reply when it is a 200. A grant Tidal has
 * ended signs the account out (401); Tidal out of reach is a 502. Any other answer becomes an HttpError: Tidal's own
 * sentence for a 404, 409, 502 or 503 (Notes or GetFlashed not linked or not answering), else `odd`. `words` replaces
 * Tidal's sentence for a status ({ 404: '...' }, or a function of Tidal's reply body).
 */
async function askTidal(account, ask, { odd = NOTES_ODD, words = {} } = {}) {
  const grant = accounts.tidalGrant(accounts.get(account.id))
  if (!grant) throw new HttpError(401, 'Sign in first.')
  if (!tidalOn) throw new HttpError(503, TIDAL_DOWN)
  let reply
  try { reply = await ask(grant) } catch (err) {
    console.log(`Tidal could not be reached for account ${account.id} (${err?.name ?? 'error'}).`)
    throw new HttpError(502, TIDAL_DOWN)
  }
  if (accounts.endIfRefused(account.id, grant, reply)) throw new HttpError(401, 'Sign in first.')
  if (reply.status === 200) return reply.body
  const word = typeof words[reply.status] === 'function' ? words[reply.status](reply.body) : words[reply.status]
  if (word) throw new HttpError(reply.status, word)
  const said = reply.body?.error
  if ([404, 409, 502, 503].includes(reply.status) && typeof said === 'string' && said && said.length <= 300) {
    throw new HttpError(reply.status, /[.!?]$/.test(said) ? said : `${said}.`)
  }
  console.log(`Tidal answered account ${account.id} with ${reply.status}.`)
  throw new HttpError(502, odd)
}

/** The account's subjects by Tidal's id (live ones only), for a note's subject as Blank numbers it. */
function subjectsByTidalId(accountId) {
  return new Map(db.all('select id, tidal_id from subjects where account_id = ? and tidal_id is not null and gone = 0', accountId)
    .map(r => [r.tidal_id, r.id]))
}

const shortText = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
// When the note was last changed in Notes, as Notes says it (a time in milliseconds or a date in words): kept as it is.
const updatedOf = v => ((typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 40) ? v : null)

function notesOnly(account) {
  if (account.sample) throw new HttpError(404, NOTES_SAMPLE)
}

/** One note from Notes through Tidal, checked: { id, title, updatedAt, blocks, subjectId } with Blank's subject number. */
async function noteFromNotes(account, id) {
  const body = await askTidal(account, grant => client.noteItem(grant, id), { words: { 404: NOTE_GONE } })
  const n = body?.note
  if (!isObject(n) || n.id !== id || !Array.isArray(n.blocks)) throw new HttpError(502, NOTES_ODD)
  return {
    id,
    title: shortText(n.title, 200) || 'Untitled note',
    updatedAt: updatedOf(n.updatedAt),
    blocks: notesBlocks(n.blocks, account.id),
    subjectId: typeof n.subjectId === 'string' ? subjectsByTidalId(account.id).get(n.subjectId) ?? null : null,
  }
}

function noteIdOf(params) {
  if (!NOTE_ID.test(params.id)) throw new HttpError(404, 'Not found.')
  return params.id
}

// The account's notes in Notes, newest first: each with its notebook's name, its headings, and the subject Tidal links its
// notebook to (Blank's number for it, or null). For New topic's "From Notes".
route('GET', '/api/notes', async (req, res, { account }) => {
  notesOnly(account)
  // A subject just added in Tidal is known before notes are matched to subjects (at most about two seconds).
  await study.refresh(account.id)
  const body = await askTidal(account, grant => client.notesList(grant))
  if (!isObject(body) || !Array.isArray(body.notes)) throw new HttpError(502, NOTES_ODD)
  const subjects = subjectsByTidalId(account.id)
  const notes = []
  for (const n of body.notes) {
    if (notes.length >= NOTES_LISTED) break
    if (!isObject(n) || typeof n.id !== 'string' || !NOTE_ID.test(n.id)) continue
    notes.push({
      id: n.id,
      title: shortText(n.title, 200) || 'Untitled note',
      notebook: shortText(n.notebook, 200),
      updatedAt: updatedOf(n.updatedAt),
      headings: (Array.isArray(n.headings) ? n.headings : []).filter(h => isObject(h) && typeof h.text === 'string' && h.text.trim())
        .slice(0, 500).map(h => ({ level: inRange(h.level, 1, 6, 1), text: shortText(h.text, 300) })),
      subjectId: typeof n.subjectId === 'string' ? subjects.get(n.subjectId) ?? null : null,
    })
  }
  send(res, 200, { notes })
})

// One note from Notes as Blank reads notes (its blocks, pictures as data: addresses), to pick its sections.
route('GET', '/api/notes/:id', async (req, res, { account, params }) => {
  notesOnly(account)
  await study.refresh(account.id)
  send(res, 200, { note: await noteFromNotes(account, noteIdOf(params)) })
})

// Keeps a copy of a note from Notes in the subject, as a note source whose content says where it came from
// (origin: { app: 'notes', id, updatedAt }); a topic is then made from it as from any note. The note is read from Notes
// here, never sent by the page, so the copy is what Notes holds, its pictures kept as files. The subject holds one copy
// of each note: one already there is given back when Notes has not changed the note since (200), and otherwise brought
// up to date as a refresh would (200, topics made from it keeping the old one); a first copy is 201.
route('POST', '/api/notes/:id/copy', async (req, res, { account, params }) => {
  notesOnly(account)
  const id = noteIdOf(params)
  const b = await readJson(req)
  openSubject(b.subjectId, account.id)
  await study.refresh(account.id)
  const note = await noteFromNotes(account, id)
  // The subject may have been removed while Notes answered.
  const subject = openSubject(b.subjectId, account.id)
  const origin = { app: 'notes', id, updatedAt: note.updatedAt }
  const had = db.get(`select * from sources where account_id = ? and subject_id = ? and kind = 'note' and notes_id = ? and retired = 0
    order by id desc limit 1`, account.id, subject.id, id)
  if (had) {
    const unchanged = note.updatedAt != null && JSON.stringify(JSON.parse(had.content).origin?.updatedAt ?? null) === JSON.stringify(note.updatedAt) &&
      had.title === note.title
    if (unchanged) return send(res, 200, sourceOut(had))
    const text = JSON.stringify({ blocks: keepPictures(account.id, note.blocks, true), origin })
    return send(res, 200, sourceOut(replaceSource(account, had, note.title, text, JSON.parse(text).blocks.length)))
  }
  const cap = capFor(account, 500, 50)
  if (listedCount(account.id) >= cap) {
    throw new HttpError(507, `You can keep up to ${fmt(cap)} PDFs and notes. Remove a PDF to make room.`)
  }
  const blocks = keepPictures(account.id, note.blocks, true)
  const text = JSON.stringify({ blocks, origin })
  roomForRows(account, ROW_BYTES + bytesOf(note.title, text))
  const r = db.run('insert into sources (account_id, subject_id, kind, title, content, item_count, notes_id, created, updated) values (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    account.id, subject.id, 'note', note.title, text, blocks.length, id, now(), now())
  send(res, 201, sourceOut(db.get('select * from sources where id = ? and account_id = ?', r.lastInsertRowid, account.id)))
})

// A copy of a note from Notes read again from Notes: its title and blocks become what Notes holds now, and its origin
// keeps the note's id with the new updatedAt. Topics made from it keep the copy as it was (replaceSource), so the answer
// may be a new source. The source is looked up again once Notes has answered: it may have been removed meanwhile (404).
route('POST', '/api/sources/:id/refresh', async (req, res, { account, params }) => {
  const held = listedSource(params.id, account.id)
  if (!held.notes_id) throw new HttpError(409, 'Only a note from Notes can be refreshed.')
  notesOnly(account)
  const note = await noteFromNotes(account, held.notes_id)
  const s = listedSource(params.id, account.id)
  if (s.notes_id !== held.notes_id) throw new HttpError(404, 'Not found.')
  const blocks = keepPictures(account.id, note.blocks, true)
  const text = JSON.stringify({ blocks, origin: { app: 'notes', id: s.notes_id, updatedAt: note.updatedAt } })
  send(res, 200, sourceOut(replaceSource(account, s, note.title, text, blocks.length)))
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

// A photo of the user's page, or a note's picture, is never kept by the browser, so another account on a shared device can't be
// shown it from the cache (as Notes serves pictures). A PDF keeps its year: its name never names another file.
const FILE_TYPES = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' }
route('GET', '/api/files/:name', async (req, res, { account, params }) => {
  const name = params.name
  if (!isOwnFile(name, account.id)) throw new HttpError(404, 'Not found.')
  const type = FILE_TYPES[extname(name)]
  await sendFile(req, res, join(FILES, name), {
    'Content-Type': type,
    'Cache-Control': type === 'application/pdf' ? 'private, max-age=31536000, immutable' : 'no-store',
  })
}, { place: false })

// A point's picture is an address (a note's picture is one of the account's files, /api/files/<name>), kept up to 300
// characters. A picture's bytes (a data: address) are never kept in a point: the page sends the note's address for it.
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
      heading: String(p.heading || '').slice(0, HEADING_MAX),
      kind: p.kind === 'whole' ? 'whole' : 'text',
      ...(p.slide != null ? { slide: int(p.slide) } : {}),
      ...(p.image && !String(p.image).startsWith('data:') ? { image: String(p.image).slice(0, 300) } : {}),
    }
  })
}

/** A topic as the page sends it ({ name, selection, points }), checked and ready to keep. */
const checkTopic = t => {
  const name = str(t.name, 120)
  const points = checkPoints(t.points)
  return { name, selection: JSON.stringify(t.selection ?? null), points: JSON.stringify(points), count: points.length }
}

/** Adds topics to the subject, all of them or (with no room for them all) none, and gives back their rows. A new topic is
 * a new star, placed in its subject's region as it is made. */
function addTopics(account, subject, source, topics) {
  const cap = capFor(account, 1000, 100)
  const total = db.get('select count(*) as n from topics where account_id = ?', account.id).n + topics.length
  if (total > cap) {
    const most = `${account.sample ? 'The sample can' : 'You can'} have up to ${fmt(cap)} topics`
    throw new HttpError(507, topics.length === 1 ? `${most}. Delete one to make room.` : `${most}, and these would make ${fmt(total)}. Add fewer, or delete some to make room.`)
  }
  roomForRows(account, topics.reduce((n, t) => n + ROW_BYTES + bytesOf(t.name, t.selection, t.points), 0))
  return db.tx(() => {
    const ids = topics.map(t => db.run(`insert into topics (account_id, subject_id, source_id, source_kind, name, selection, points, point_count, created, updated)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, account.id, subject.id, source?.id ?? null, source?.kind ?? 'keyfacts', t.name, t.selection, t.points, t.count, now(), now()).lastInsertRowid)
    ensureSky(db, account.id)
    return ids.map(id => db.get('select * from topics where id = ? and account_id = ?', id, account.id))
  })
}

route('POST', '/api/topics', async (req, res, { account }) => {
  const b = await readJson(req)
  const subject = openSubject(b.subjectId, account.id)
  const source = b.sourceId != null ? listedSource(b.sourceId, account.id) : null
  if (source && source.subject_id !== subject.id) throw new HttpError(409, 'That source belongs to another subject.')
  const [made] = addTopics(account, subject, source, [checkTopic(b)])
  send(res, 201, topicOut(made, true))
})

// Several topics from one note, one for each of its headings: in the note's subject, all of them or none.
route('POST', '/api/sources/:id/topics', async (req, res, { account, params }) => {
  const { topics } = await readJson(req)
  const source = listedSource(params.id, account.id)
  const subject = openSubject(source.subject_id, account.id)
  if (!Array.isArray(topics) || !topics.length) throw new HttpError(400, 'There are no topics to add.')
  if (topics.length > TOPICS_AT_ONCE) throw new HttpError(400, `You can add up to ${TOPICS_AT_ONCE} topics at once.`)
  if (!topics.every(isObject)) throw new HttpError(400, 'A topic could not be read.')
  const made = addTopics(account, subject, source, topics.map(checkTopic))
  send(res, 201, { topics: made.map(t => topicOut(t)) })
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
    // Its points' pictures go with it once nothing else names them, and an old copy of its source kept only for it.
    const pictures = [...t.points.matchAll(KEPT_PICTURES)].map(m => m[1])
    if (t.source_id) dropRetired(account.id, t.source_id)
    storage.removeUnused(account.id, [...photos, ...pictures])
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
// as the page is hidden). Each keeps the page's clock (`seconds`) and its go until `target` (0 for
// none) when sent, so a sitting opened again carries on from them (sittings.mjs); a finished sitting keeps what it had.
// Either may be left out; a bad one is a 400 and nothing changes. Tidal hears of it at most once a minute. `leaving:
// true` says the page is left inside the app (Back, a link, any other page; never as it is hidden or closed): kept with the clock as the sitting's leave, Tidal is asked nothing, and the sitting is not in use for Tidal's
// timer until it is heard from again. `opened: true` says the page has just opened the sitting, as its pings do until
// one is answered: after a leave, that one settles it again as a new start would, while another page's ping only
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
// `n` (optional) is the number the page expects it to have: the same round sent again, because the answer to the first was
// lost on the way, is answered as the first was and not kept twice, even once the sitting has ended. `looked` (optional,
// true or false) says the material was read just before it.
// A sitting keeps up to 200 rounds, and a sample up to 5,000 in all (a 507 with a sentence; the admin has no cap).
route('POST', '/api/sittings/:id/rounds', async (req, res, { account, params }) => {
  const held = own('sittings', params.id, account.id)
  const b = await readJson(req)
  const s = sameSitting(held, account.id)
  const t = db.get('select points from topics where id = ? and account_id = ?', s.topic_id, account.id)
  if (!t) throw new HttpError(404, 'Not found.')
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
  if (b.looked !== undefined && typeof b.looked !== 'boolean') throw new HttpError(400, 'Expected looked to be true or false.')
  const photo = b.photo ? String(b.photo) : null
  if (photo && !isOwnFile(photo, account.id, '.jpg')) throw new HttpError(400, 'That photo could not be found.')
  const elapsed = b.seconds === undefined ? undefined : clockOf(b.seconds)
  const attempt = String(b.attempt || '').slice(0, 100_000)
  const marks = JSON.stringify(results)
  if (b.n !== undefined) {
    if (!isCount(b.n)) throw new HttpError(400, "Expected the round's number.")
    const kept = db.get('select n, got, total from rounds where sitting_id = ? and n = ? and kind = ? and mode = ? and attempt = ? and results = ?',
      s.id, b.n, kind, mode, attempt, marks)
    if (kept) return send(res, 201, kept)
  }
  if (s.ended != null) throw new HttpError(409, 'This sitting has already ended.')
  if (!account.admin && db.get('select count(*) as n from rounds where sitting_id = ?', s.id).n >= ROUNDS_MAX) {
    throw new HttpError(507, `A sitting can have up to ${ROUNDS_MAX} rounds. Finish this one and start another.`)
  }
  const cap = capFor(account, Infinity, SAMPLE_ROUNDS)
  if (cap < Infinity && db.get('select count(*) as n from rounds r join sittings x on x.id = r.sitting_id where x.account_id = ?', account.id).n >= cap) {
    throw new HttpError(507, `The sample can keep up to ${fmt(cap)} rounds. Delete a topic to make room.`)
  }
  roomForRows(account, ROW_BYTES + bytesOf(attempt, marks))
  const n = (db.get('select max(n) as n from rounds where sitting_id = ?', s.id).n || 0) + 1
  db.run(`insert into rounds (sitting_id, n, kind, mode, looked, attempt, photo, results, got, total, created) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    s.id, n, kind, mode, b.looked ? 1 : 0, attempt, photo, marks, got, total, now())
  db.run('update topics set updated = ? where id = ? and account_id = ?', now(), s.topic_id, account.id)
  keepActivity(db, account.id, s.id, now(), { elapsed })
  send(res, 201, { n, got, total })
})

// Finishing a sitting says what it did to the star (before and after, healed, first light), which star needs attention next,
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
  // A star that goes supernova at its own sitting's end was seen to by the user then: Tonight doesn't play the moment for it.
  if (first && after.stage === 'nova') {
    db.run('update topics set nova_seen_at = max(coalesce(nova_seen_at, 0), ?) where id = ? and account_id = ?', after.novaAt, s.topic_id, account.id)
  }
  const rounds = (h.bySitting.get(s.id) || []).map(roundOut)
  const at = now()
  const up = nextToDo(accountTopics(db, account.id, at).filter(x => x.id !== s.topic_id), subjectsOf(db, account.id, at), at)
  send(res, 200, { before, after, healed, firstLight, seconds: done.seconds, rounds, next: up ? skyStar(up.item) : null, nextExam: up?.exam ?? null, tidal })
})

// A past sitting to look back at, from its row on the topic's page: what was written in each of its rounds, or the photo of
// the page, with its marks; and the topic's points as they are now (one tidied away since is left in the marks alone). A
// sitting with no round kept has no row there and nothing to show: a 404, as another account's is.
route('GET', '/api/sittings/:id', (req, res, { account, params }) => {
  const s = own('sittings', params.id, account.id)
  const t = own('topics', s.topic_id, account.id)
  const rounds = roundsWritten(db, account.id, s.id)
  if (!rounds.length) throw new HttpError(404, 'Not found.')
  send(res, 200, {
    sitting: { ...sittingOut(s, rounds), rounds: rounds.map(r => ({ ...roundOut(r), attempt: r.attempt, photo: r.photo, results: r.results })) },
    topic: { id: t.id, name: t.name, points: JSON.parse(t.points) },
    subject: subjectsOf(db, account.id, now()).find(x => x.id === t.subject_id),
  })
})

// What is said over cards cut from the lines (cards.mjs cutCards), and why the AI didn't write them.
const CUT = 'Each is one of your own lines to finish.'
const CUT_NO_KEY = `${CUT} Add an AI key in Tidal and Blank writes proper questions instead.`
const CUT_SAMPLE = `${CUT} With a Tidal account and an AI key, Blank writes proper questions instead.`
const AI_FAILED = "The AI couldn't write these, so each is one of your own lines to finish."
const AI_ODD = "Its answer couldn't be read."
// Tidal's own words for what Anthropic said: only these are passed on.
const AI_SAID = ['Anthropic refused your AI key. Check it in Tidal.', 'Anthropic is busy. Try again in a minute.', "Anthropic didn't answer properly."]
const AI_WORDS = {
  422: body => (body?.error === 'refused' ? "It wouldn't answer." : body?.error === 'too_long' ? 'Its answer was too long.' : AI_ODD),
  429: "You've used your AI requests for this hour. Try again later.",
  502: body => (AI_SAID.includes(body?.message) ? body.message : AI_SAID[2]),
  504: 'It took too long.',
}
// The missed points the AI is asked about in one call (its answer is well within CARDS_TOKENS then).
const POINTS_A_CALL = 40
const CARDS_TOKENS = 8000

/** Cards for the points `missed` (ids) written by the account's own AI, with the key it keeps in Tidal. All of them or
 * none: a call that fails is an HttpError, its status Tidal's. */
async function writtenCards(account, topic, lines, missed) {
  const calls = Array.from({ length: Math.ceil(missed.length / POINTS_A_CALL) }, (_, i) => new Set(missed.slice(i * POINTS_A_CALL, (i + 1) * POINTS_A_CALL)))
  const cards = await Promise.all(calls.map(async some => {
    const content = [{ type: 'text', text: cardsPrompt({ ...topic, lines, missed: some }) }]
    const body = await askTidal(account, grant => client.ai(grant, { tier: 'fast', maxTokens: CARDS_TOKENS, content }), { odd: AI_ODD, words: AI_WORDS })
    const written = cardsFrom(typeof body?.text === 'string' ? body.text : '', lines, some)
    if (!written.length) throw new HttpError(502, AI_ODD)
    return written
  }))
  return cards.flat().slice(0, CARDS_AT_ONCE)
}

// A topic's missed points as cards to look over before any is sent: { cards: [{ front, back, points }], by, said, again }.
// The account's own AI writes them (by: 'ai') when it has a key in Tidal. A sample's, one's with no key, and any the AI
// can't write are cut from the lines themselves (by: 'lines'), `said` says why, and `again` that asking again may help.
// Nothing is kept here.
route('POST', '/api/cards/drafts', async (req, res, { account }) => {
  const b = await readJson(req)
  const t = own('topics', b.topicId, account.id)
  const asked = new Set(Array.isArray(b.points) ? b.points : [])
  if (asked.size > CARDS_AT_ONCE) throw new HttpError(400, `Up to ${CARDS_AT_ONCE} points can be made into cards at once.`)
  const points = JSON.parse(t.points)
  const missed = points.filter(p => p.kind === 'text' && asked.has(p.id)).map(p => p.id)
  if (!missed.length) throw new HttpError(400, 'There are no points to make cards from.')
  const note = t.source_id && t.source_kind === 'note' ? db.get('select content from sources where id = ? and account_id = ?', t.source_id, account.id) : null
  const lines = cardLines(points, note ? JSON.parse(note.content).blocks : null)
  const cut = (said, again = false) => send(res, 200, { cards: cutCards(lines, new Set(missed)), by: 'lines', said, again })
  if (account.sample) return cut(CUT_SAMPLE)
  const subject = own('subjects', t.subject_id, account.id)
  try {
    const cards = await writtenCards(account, { subject: `${subject.code} ${subject.name}`.trim(), topic: t.name }, lines, missed)
    send(res, 200, { cards, by: 'ai', said: '', again: false })
  } catch (e) {
    if (!(e instanceof HttpError) || e.status === 401) throw e
    if (e.status === 409) return cut(CUT_NO_KEY)
    // A Tidal with no AI set up, or from before it had any.
    if (e.status === 503 || e.status === 404) return cut(CUT)
    cut(`${AI_FAILED} ${e.message}`, true)
  }
}, { room: false })

// Missed points become GetFlashed cards. A Tidal account's go through Tidal to the deck Tidal links to the subject, up to
// CARDS_A_CALL at a time; a sample account's are kept here, as the sample is never linked to Tidal. The page shows the
// sentence of a refusal as it is.
route('POST', '/api/cards', async (req, res, { account }) => {
  const b = await readJson(req)
  const subject = own('subjects', b.subjectId, account.id)
  if (!Array.isArray(b.cards) || !b.cards.length) throw new HttpError(400, 'There are no cards to send.')
  if (b.cards.length > CARDS_AT_ONCE) throw new HttpError(400, `Up to ${CARDS_AT_ONCE} cards can be sent at once.`)
  if (!b.cards.every(isObject)) throw new HttpError(400, 'A card could not be read.')
  const cards = b.cards.map(c => ({ front: str(c.front, FRONT_MAX), back: str(c.back, BACK_MAX) }))
  if (!account.sample) return send(res, 201, { sent: await cardsThroughTidal(account, subject, cards), deck: subject.code })
  if (db.get('select count(*) as n from cards where account_id = ?', account.id).n + cards.length > SAMPLE_CARDS) {
    throw new HttpError(507, `The sample can keep up to ${fmt(SAMPLE_CARDS)} cards, and these would go past that.`)
  }
  roomForRows(account, cards.length * ROW_BYTES + bytesOf(...cards.flatMap(c => [c.front, c.back])))
  db.tx(() => {
    for (const c of cards) db.run('insert into cards (account_id, subject_id, front, back, created) values (?, ?, ?, ?, ?)', account.id, subject.id, c.front, c.back, now())
  })
  send(res, 201, { sent: cards.length, deck: subject.code })
})

// GetFlashed reads at most 1 MB a call: a call's cards are kept well under that as JSON, as well as to CARDS_A_CALL.
const CARDS_CALL_BYTES = 900_000

/** The cards in calls of at most CARDS_A_CALL and about CARDS_CALL_BYTES each, in order. */
function cardCalls(cards) {
  const calls = []
  let call = []
  let size = 0
  for (const c of cards) {
    const bytes = Buffer.byteLength(JSON.stringify(c)) + 1
    if (call.length === CARDS_A_CALL || (call.length && size + bytes > CARDS_CALL_BYTES)) {
      calls.push(call)
      call = []
      size = 0
    }
    call.push(c)
    size += bytes
  }
  if (call.length) calls.push(call)
  return calls
}

/**
 * Sends the cards to GetFlashed through Tidal, a call at a time (cardCalls), and resolves to how many went. Tidal's copy
 * of the subjects is read first when due, so a subject removed in Tidal says so. A refusal of the first call is the whole
 * answer (no deck: a 409; GetFlashed or Tidal out of reach: a 502). One of a later call says how many went before it, and
 * carries that number as `sent`, so the page can leave those out of a second try.
 */
async function cardsThroughTidal(account, held, cards) {
  await study.refresh(account.id)
  const subject = db.get('select * from subjects where id = ? and account_id = ?', held.id, account.id)
  if (!subject || subject.gone) throw new HttpError(409, SUBJECT_GONE)
  if (!subject.tidal_id) throw new HttpError(409, NO_DECK)
  let sent = 0
  for (const call of cardCalls(cards)) {
    try {
      await askTidal(account, grant => client.sendCards(grant, subject.tidal_id, call), {
        // Tidal's own 404 is a subject it has deleted (not yet read here); any other is GetFlashed's, for the deck.
        odd: FLASHCARDS_ODD, words: { 404: body => (body?.error === 'Subject not found.' ? SUBJECT_GONE : NO_DECK_FOUND), 409: NO_DECK, 502: FLASHCARDS_DOWN },
      })
      sent += call.length
    } catch (e) {
      if (!sent || !(e instanceof HttpError)) throw e
      throw new HttpError(e.status, `${sent} of the ${cards.length} cards reached GetFlashed before it stopped. ${e.message}`, { sent })
    }
  }
  return sent
}

// ---------- static page ----------

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream',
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
  // No other site's window keeps a hold on Blank's.
  'Cross-Origin-Opener-Policy': 'same-origin',
}
// Over HTTPS, the browser is told to come back only over HTTPS for a year, so no request of its ever reaches Blank in
// the clear, where the cookies' __Host- names can't be used.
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
    if (account?.sample) fromSample.add(req)
    if (account && r.place) takePlace(req, res, account)
    // Every change but a removal waits for room on the disk; the admin's never does.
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
  // What an account is sent is for this site's pages only, whatever a browser is asked to load it as.
  if (req.url.startsWith('/api/')) res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  try {
    let url
    try { url = new URL(req.url, 'http://local') } catch { throw new HttpError(400, BAD_ADDRESS) }
    await handle(req, res, url)
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500
    if (status === 500) console.error(e)
    if (!res.headersSent) send(res, status, { error: status === 500 ? 'Something went wrong.' : e.message, ...(status === 500 ? {} : e.extra ?? {}) })
    else res.end()
  }
})

if (!config.tidalUrl || !config.tidalPublicUrl || !config.appKey) {
  console.warn('Tidal is not set up (TIDAL_URL, TIDAL_PUBLIC_URL and TIDAL_APP_KEY), so nobody can sign in.')
}

// Tidal's list of deleted accounts, the sample accounts that have had their day, the sittings left with no activity for
// 12 hours, and the uploads nothing names a day on: a minute after the start, then hourly.
if (config.tidalUrl && config.appKey) startDeletedSweep({ client, accounts, adminId: config.adminId })
startSampleSweep({ accounts })
startIdleSweep({ db, timer })
repeat(() => storage.removeUnnamed(now()), 60_000, 60 * 60_000, 'A sweep of unused files')

// The space of what the sweeps and the pages removed goes back to the disk, hourly.
repeat(() => db.shrink(), 5 * 60_000, 60 * 60_000, 'Giving space back')

// A connection on which nothing moves for this long is closed, so replies nobody reads can't be held for ever.
server.timeout = 2 * 60_000
server.listen(config.port, config.host, () => console.log(`blank on http://${config.host}:${config.port}${PREVIEW ? ' (preview)' : ''}`))
