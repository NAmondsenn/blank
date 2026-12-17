// Blank's server: JSON API, uploads, signing in through Tidal and the built page. No packages, only Node's built-ins.
// The settings are listed in README.md and read by config.mjs; signing in is auth.mjs, accounts and sessions accounts.mjs,
// subjects, exams and the timer from Tidal tidal-sync.mjs, what visitors see preview.mjs, room for files storage.mjs.
import { createServer } from 'node:http'
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs'
import { join, extname, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { readConfig } from './config.mjs'
import { openDb } from './db.mjs'
import { addressOf, rateKey, rateLimit, sameOrigin, takeAll } from './http.mjs'
import { tidalClient } from './tidal-client.mjs'
import { openAccounts, isOwnFile, newFileName } from './accounts.mjs'
import { openFlowKey, flowCookie, authStart, authCallback, sessionFor, sessionToken, sessionCookie, clearSessionCookie, googleOffer, within } from './auth.mjs'
import { startDeletedSweep, startSampleSweep } from './deleted.mjs'
import { openStudySync, openSittingTimer } from './tidal-sync.mjs'
import { previewData, previewCache } from './preview.mjs'
import { openStorage } from './storage.mjs'
import { topicStats, mostMissed, suggestions, sittingSummary, todayLabel, nextExam, brightFigures, weekFigures, novaUnseen } from './stats.mjs'
import { starState, sittingEffect, lifeLine, mostUrgent } from './stars.mjs'
import { ensureSky, subjectsOf, examsOf, topicHistory, accountTopics, skyStar } from './sky-data.mjs'
import { seedSample } from './seed.mjs'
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
// The admin's sky for visitors, worked out at most once a minute (Blank's admin is TIDAL_ADMIN_ACCOUNT_ID).
const preview = previewCache({ compute: at => previewData(db, accounts.byTidalId(config.adminId)?.id ?? null, at) })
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

/** The account's subject, for something new in it: one deleted in Tidal keeps its stars but takes nothing new. */
function openSubject(id, accountId) {
  const subject = own('subjects', id, accountId)
  if (subject.gone) throw new HttpError(409, 'That subject was removed in Tidal.')
  return subject
}

function sourceOut(s, full = true) {
  const content = JSON.parse(s.content)
  const meta = s.kind === 'pdf' ? { slides: content.slides?.length || 0 }
    : s.kind === 'template' ? { prompts: content.prompts?.length || 0 }
    : { blocks: content.blocks?.length || 0 }
  return { id: s.id, subjectId: s.subject_id, kind: s.kind, title: s.title, updated: s.updated, meta, ...(full ? { content } : {}) }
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
const route = (method, pattern, handler, opts = {}) => {
  const keys = []
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)' }) + '$')
  routes.push({ method, re, keys, handler, auth: opts.auth !== false })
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
route('POST', '/api/logout', (req, res) => {
  accounts.endSession(sessionToken(req))
  res.setHeader('Set-Cookie', clearSessionCookie(req))
  send(res, 200, { ok: true })
}, { auth: false })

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

// For visitors who have not signed in (type PreviewData): the admin's sky as anonymous stars and this week's numbers,
// the same for everyone and worked out once a minute, so caches may keep it for that minute. No session is read, so the
// reply never sets a cookie.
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
  // A sample account never calls Tidal, so none of its time is counted there (ruling R22).
  if (account.sample) week.inTidal = 'none'
  send(res, 200, {
    subjects, stars, today: todayLabel(at), nextExam: nextExam(examsOf(db, account.id), at), bright: brightFigures(stars),
    week, healed, novaUnseen: novaUnseen(topics, at), suggestions: suggestions(subjects, topics), open: latestOpenSitting(db, account.id, at),
  })
})

route('GET', '/api/sources', async (req, res, { account }) => {
  await study.refresh(account.id)
  const rows = db.all('select * from sources where account_id = ? order by updated desc', account.id)
  send(res, 200, { sources: rows.map(s => sourceOut(s, false)), subjects: subjectsOf(db, account.id, now()) })
})

route('GET', '/api/sources/:id', (req, res, { account, params }) => send(res, 200, sourceOut(own('sources', params.id, account.id))))

// A PDF source names one of the account's own uploads, so its pages can be served to the account that made it.
function checkSourceContent(kind, content, accountId) {
  if (!content || typeof content !== 'object') throw new HttpError(400, 'The source has no content.')
  if (kind === 'template') {
    if (!Array.isArray(content.prompts) || content.prompts.length > 200) throw new HttpError(400, 'That template could not be read.')
    content.prompts = content.prompts.map(p => ({ prompt: String(p.prompt || '').slice(0, 300), answer: String(p.answer || '').slice(0, 4000) }))
  } else if (kind === 'pdf') {
    if (!isOwnFile(content.file, accountId, '.pdf')) throw new HttpError(400, 'That file could not be found.')
    if (!Array.isArray(content.slides) || content.slides.length > 600) throw new HttpError(400, 'Those slides could not be read.')
  } else if (kind === 'note') {
    if (!Array.isArray(content.blocks)) throw new HttpError(400, 'That note could not be read.')
  } else throw new HttpError(400, 'That kind of source is unknown.')
  return content
}

route('POST', '/api/sources', async (req, res, { account }) => {
  const b = await readJson(req)
  const subject = openSubject(b.subjectId, account.id)
  const kind = String(b.kind)
  const content = checkSourceContent(kind, b.content, account.id)
  const r = db.run('insert into sources (account_id, subject_id, kind, title, content, created, updated) values (?, ?, ?, ?, ?, ?, ?)',
    account.id, subject.id, kind, str(b.title), JSON.stringify(content), now(), now())
  send(res, 201, sourceOut(db.get('select * from sources where id = ?', r.lastInsertRowid)))
})

route('PUT', '/api/sources/:id', async (req, res, { account, params }) => {
  const s = own('sources', params.id, account.id)
  const b = await readJson(req)
  const title = b.title != null ? str(b.title) : s.title
  const content = b.content != null ? JSON.stringify(checkSourceContent(s.kind, b.content, account.id)) : s.content
  db.run('update sources set title = ?, content = ?, updated = ? where id = ?', title, content, now(), s.id)
  send(res, 200, sourceOut(db.get('select * from sources where id = ?', s.id)))
})

// A source goes once no star is made from it, and its PDF with it once nothing of the account names that file.
const SOURCE_WORD = { pdf: 'PDF', note: 'note', template: 'template' }
route('DELETE', '/api/sources/:id', (req, res, { account, params }) => {
  const s = own('sources', params.id, account.id)
  const stars = db.get('select count(*) as n from topics where source_id = ? and account_id = ?', s.id, account.id).n
  if (stars) throw new HttpError(409, `This ${SOURCE_WORD[s.kind] ?? 'source'} is used by ${stars} ${stars === 1 ? 'star' : 'stars'}.`)
  const file = s.kind === 'pdf' ? JSON.parse(s.content).file : null
  db.run('delete from sources where id = ? and account_id = ?', s.id, account.id)
  if (typeof file === 'string') storage.removeUnused(account.id, [file])
  send(res, 200, { ok: true })
})

route('GET', '/api/keyfacts/:subjectId', (req, res, { account, params }) => {
  const subject = own('subjects', params.subjectId, account.id)
  send(res, 200, { facts: keyFacts(account.id, subject.id) })
})

// An upload is refused before any of it is written when the account has no room left for it, or the data disk is nearly
// full (storage.mjs); its room is held while it arrives, so two at once can't both slip under the limit.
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
    let seen = 0
    req.on('data', c => { seen += c.length; if (seen > MAX_UPLOAD) req.destroy(new HttpError(413, 'That file is too large.')) })
    try { await pipeline(req, createWriteStream(path, { mode: 0o600 })) } catch (e) {
      removeFile(path)
      throw e instanceof HttpError ? e : new HttpError(400, 'The upload failed.')
    }
    // The account may have been signed out, run out or removed while the file arrived: then the file goes with it.
    if (!accounts.live(account.id)) {
      removeFile(path)
      throw new HttpError(401, 'Sign in first.')
    }
    send(res, 201, { file: name })
  } finally {
    room.release()
  }
})

function removeFile(path) {
  try { unlinkSync(path) } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
}

route('GET', '/api/files/:name', (req, res, { account, params }) => {
  const name = params.name
  if (!isOwnFile(name, account.id)) throw new HttpError(404, 'Not found.')
  const path = join(FILES, name)
  if (!existsSync(path)) throw new HttpError(404, 'Not found.')
  res.writeHead(200, {
    'Content-Type': name.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg',
    'Content-Length': statSync(path).size,
    'Cache-Control': 'private, max-age=31536000, immutable',
  })
  createReadStream(path).pipe(res)
})

function checkPoints(points) {
  if (!Array.isArray(points) || !points.length || points.length > 2000) throw new HttpError(400, 'A topic needs at least one point.')
  const ids = new Set()
  return points.map(p => {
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
  const r = db.run(`insert into topics (account_id, subject_id, source_id, source_kind, name, selection, points, created, updated)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?)`, account.id, subject.id, source?.id ?? null, sourceKind, str(b.name, 120),
  JSON.stringify(b.selection ?? null), JSON.stringify(checkPoints(b.points)), now(), now())
  ensureSky(db, account.id)
  send(res, 201, topicOut(db.get('select * from topics where id = ?', r.lastInsertRowid), true))
})

// The topic with its star now, its life over the last 60 days, and its sitting to carry on, if one is open (sittings.mjs).
route('GET', '/api/topics/:id', async (req, res, { account, params }) => {
  const t = own('topics', params.id, account.id)
  await study.refresh(account.id)
  const at = now()
  const source = t.source_id ? db.get('select * from sources where id = ?', t.source_id) : null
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
  db.run('update topics set nova_seen_at = ? where id = ?', now(), t.id)
  send(res, 200, { ok: true })
})

route('PUT', '/api/topics/:id', async (req, res, { account, params }) => {
  const t = own('topics', params.id, account.id)
  const b = await readJson(req)
  const name = b.name != null ? str(b.name, 120) : t.name
  const points = b.points != null ? JSON.stringify(checkPoints(b.points)) : t.points
  db.run('update topics set name = ?, points = ?, updated = ? where id = ?', name, points, now(), t.id)
  send(res, 200, topicOut(db.get('select * from topics where id = ?', t.id), true))
})

// A star goes with its sittings and rounds, and its rounds' photos with them once nothing of the account names them.
// Tidal's timer, if one of its sittings has it, is stopped first as a finish would stop it (tidal-sync.mjs), while the
// rows that say whose it is are still there.
route('DELETE', '/api/topics/:id', async (req, res, { account, params }) => {
  const t = own('topics', params.id, account.id)
  await timer.beforeDelete(t.id, account.id)
  const photos = db.all(`select distinct r.photo from rounds r join sittings s on s.id = r.sitting_id
    where s.topic_id = ? and s.account_id = ? and r.photo is not null`, t.id, account.id).map(r => r.photo)
  db.run('delete from topics where id = ? and account_id = ?', t.id, account.id)
  storage.removeUnused(account.id, photos)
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
// Its start is its first activity.
route('POST', '/api/sittings', async (req, res, { account }) => {
  const b = await readJson(req)
  const target = b.target === undefined ? null : goUntilOf(b.target)
  const t = own('topics', b.topicId, account.id)
  const at = now()
  const id = Number(db.run('insert into sittings (account_id, topic_id, started, target, active_at) values (?, ?, ?, ?, ?)',
    account.id, t.id, at, target, at).lastInsertRowid)
  send(res, 201, { id, tidal: timer.start(id, account.id) })
})

// The page says someone is at the sitting: once at its start, then at most once a minute while someone is there (and
// as the page is hidden, rulings R25 and R26). Each keeps the page's clock (`seconds`) and its go until `target` (0 for
// none) when sent, so a sitting opened again carries on from them (sittings.mjs); a finished sitting keeps what it had.
// Either may be left out; a bad one is a 400 and nothing changes. Tidal hears of it at most once a minute. Always
// { ok: true, tidal } with how the sitting stands in Tidal now: 'pending', 'counting' or 'off'.
route('POST', '/api/sittings/:id/activity', async (req, res, { account, params }) => {
  const s = own('sittings', params.id, account.id)
  const b = await readJson(req)
  const elapsed = b.seconds === undefined ? undefined : clockOf(b.seconds)
  const target = b.target === undefined ? undefined : goUntilOf(b.target)
  keepActivity(db, account.id, s.id, now(), { elapsed, target })
  send(res, 200, { ok: true, tidal: await timer.activity(s.id, account.id) })
})

// A round saved: its marks, and the page's clock at the save (`seconds`, optional), kept as an activity keeps it.
route('POST', '/api/sittings/:id/rounds', async (req, res, { account, params }) => {
  const s = own('sittings', params.id, account.id)
  const t = db.get('select points from topics where id = ?', s.topic_id)
  const pointIds = new Set(JSON.parse(t.points).map(p => p.id))
  const b = await readJson(req)
  if (db.get('select ended from sittings where id = ?', s.id).ended != null) throw new HttpError(409, 'This sitting has already ended.')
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
  const n = (db.get('select max(n) as n from rounds where sitting_id = ?', s.id).n || 0) + 1
  db.run(`insert into rounds (sitting_id, n, kind, mode, attempt, photo, results, got, total, created) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    s.id, n, kind, mode, String(b.attempt || '').slice(0, 100_000), photo, JSON.stringify(results), got, total, now())
  db.run('update topics set updated = ? where id = ?', now(), s.topic_id)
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
  const s = own('sittings', params.id, account.id)
  const b = await readJson(req)
  const seconds = clockOf(b.seconds)
  const first = db.run('update sittings set ended = ?, seconds = ? where id = ? and ended is null', now(), seconds, s.id).changes > 0
  const tidal = timer.finish(s.id, account.id, first).word
  // Its topic may have been deleted (and the sitting with it) while the body was read.
  const done = db.get('select ended, seconds from sittings where id = ?', s.id)
  if (!done) throw new HttpError(404, 'Not found.')
  const h = topicHistory(db, account.id, s.topic_id)
  const score = h.scores[h.sittings.findIndex(x => x.id === s.id)] // read at the stored end, so a repeat finish matches the first
  const { before, after, healed, firstLight } = sittingEffect(h.scores, score)
  const rounds = (h.bySitting.get(s.id) || []).map(r => ({ n: r.n, kind: r.kind, mode: r.mode, got: r.got, total: r.total }))
  const next = mostUrgent(accountTopics(db, account.id, now()).filter(x => x.id !== s.topic_id))[0]
  send(res, 200, { before, after, healed, firstLight, seconds: done.seconds, rounds, next: next ? skyStar(next) : null, tidal })
})

// Missed points become GetFlashed cards. In the preview they are kept here; live, they go to GetFlashed's internal endpoint.
route('POST', '/api/cards', async (req, res, { account }) => {
  const b = await readJson(req)
  const subject = own('subjects', b.subjectId, account.id)
  if (!Array.isArray(b.cards) || !b.cards.length || b.cards.length > 200) throw new HttpError(400, 'There are no cards to send.')
  db.tx(() => {
    for (const c of b.cards) db.run('insert into cards (account_id, subject_id, front, back, created) values (?, ?, ?, ?, ?)',
      account.id, subject.id, str(c.front, 1000), str(c.back, 4000), now())
  })
  send(res, 201, { sent: b.cards.length, deck: subject.code })
})

// ---------- static page ----------

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
  '.json': 'application/json', '.wasm': 'application/wasm', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream',
}

function serveStatic(req, res, pathname) {
  let path = resolve(join(DIST, decodeURIComponent(pathname)))
  if (!path.startsWith(DIST)) path = join(DIST, 'index.html')
  if (!existsSync(path) || statSync(path).isDirectory()) path = join(DIST, 'index.html')
  if (!existsSync(path)) { res.writeHead(503); return res.end('Not built yet') }
  const hashed = pathname.startsWith('/assets/')
  res.writeHead(200, {
    'Content-Type': TYPES[extname(path)] || 'application/octet-stream',
    'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  createReadStream(path).pipe(res)
}

const SECURITY = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
}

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
  return { id: who.account.id, sample: Boolean(who.account.sample) }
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

// Tidal's list of deleted accounts, the sample accounts that have had their day, and the sittings left with no activity
// for 12 hours: a minute after the start, then hourly.
if (config.tidalUrl && config.appKey) startDeletedSweep({ client, accounts, adminId: config.adminId })
startSampleSweep({ accounts })
startIdleSweep({ db, timer })

server.listen(config.port, config.host, () => console.log(`blank on http://${config.host}:${config.port}${PREVIEW ? ' (preview)' : ''}`))
