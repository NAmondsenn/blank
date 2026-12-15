// Blank's server: JSON API, uploads and the built page. No packages, only Node's built-ins.
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs'
import { join, extname, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { openDb } from './db.mjs'
import { topicStats, mostMissed, suggestions, sittingSummary, dayStart, localDate, todayLabel, nextExam, brightFigures, weekFigures, novaUnseen } from './stats.mjs'
import { starState, sittingScore, sittingEffect, lifeLine, mostUrgent } from './stars.mjs'
import { subjectSlot, placeStar, lowestFreeSlot } from './sky.mjs'
import { seedSample } from './seed.mjs'

// Days and weeks are London's (Tonight's date, "this week", how far off an exam is).
process.env.TZ ||= 'Europe/London'

const PORT = Number(process.env.PORT || 8795)
const HOST = process.env.HOST || '127.0.0.1'
const DATA = resolve(process.env.BLANK_DATA || './data')
const DIST = resolve(process.env.BLANK_DIST || './dist')
const PREVIEW = process.env.BLANK_PREVIEW === '1'
const FILES = join(DATA, 'files')
const COOKIE = 'blank_session'
const SESSION_DAYS = 90
const MAX_UPLOAD = 60 * 1024 * 1024
const MAX_JSON = 4 * 1024 * 1024

mkdirSync(FILES, { recursive: true })
const db = openDb(DATA)

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

const now = () => Date.now()

// ---------- sessions ----------

function readCookie(req, name) {
  const header = req.headers.cookie || ''
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return decodeURIComponent(v.join('='))
  }
  return null
}

function sessionCookie(token, maxAgeDays) {
  const secure = process.env.BLANK_INSECURE_COOKIE === '1' ? '' : '; Secure'
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeDays * 86400}${secure}`
}

function currentAccount(req) {
  const token = readCookie(req, COOKIE)
  if (!token) return null
  const row = db.get(`select a.*, s.last_used from login_sessions s join accounts a on a.id = s.account_id where s.token = ?`, token)
  if (!row) return null
  if (now() - row.last_used > SESSION_DAYS * 86_400_000) {
    db.run('delete from login_sessions where token = ?', token)
    return null
  }
  if (now() - row.last_used > 3_600_000) db.run('update login_sessions set last_used = ? where token = ?', now(), token)
  return { id: row.id, username: row.username, displayName: row.display_name }
}

function startSession(res, accountId) {
  const token = randomBytes(32).toString('base64url')
  db.run('insert into login_sessions (token, account_id, created, last_used) values (?, ?, ?, ?)', token, accountId, now(), now())
  res.setHeader('Set-Cookie', sessionCookie(token, SESSION_DAYS))
}

// ---------- helpers ----------

async function readBody(req, limit) {
  const chunks = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > limit) throw new HttpError(413, 'Too large')
    chunks.push(c)
  }
  return Buffer.concat(chunks)
}

async function readJson(req) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'Expected JSON')
  try { return JSON.parse((await readBody(req, MAX_JSON)).toString('utf8') || '{}') } catch (e) {
    if (e instanceof HttpError) throw e
    throw new HttpError(400, 'Bad JSON')
  }
}

function send(res, status, body) {
  const json = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(json)
}

const str = (v, max = 200) => {
  if (typeof v !== 'string') throw new HttpError(400, 'Expected text')
  const t = v.trim()
  if (!t || t.length > max) throw new HttpError(400, 'Text missing or too long')
  return t
}
const int = v => {
  const n = Number(v)
  if (!Number.isInteger(n) || n < 0) throw new HttpError(400, 'Expected a number')
  return n
}

function own(table, id, accountId) {
  const row = db.get(`select * from ${table} where id = ? and account_id = ?`, int(id), accountId)
  if (!row) throw new HttpError(404, 'Not found')
  return row
}

// Every subject gets the lowest free sky slot, and every topic a place in its subject's region, the first time they are
// read; neither moves after. Rows from before the sky get theirs this way too.
function ensureSky(accountId) {
  const unslotted = db.all('select id, slot from subjects where account_id = ? and (slot is null or sky_r is null) order by id', accountId)
  const unplaced = db.all('select id, subject_id from topics where account_id = ? and sky_x is null order by id', accountId)
  if (!unslotted.length && !unplaced.length) return
  db.tx(() => {
    const used = new Set(db.all('select slot from subjects where account_id = ? and slot is not null', accountId).map(s => s.slot))
    for (const s of unslotted) {
      const slot = s.slot ?? lowestFreeSlot(used)
      used.add(slot)
      const { cx, cy, r } = subjectSlot(slot)
      db.run('update subjects set slot = ?, sky_cx = ?, sky_cy = ?, sky_r = ? where id = ?', slot, cx, cy, r, s.id)
    }
    const taken = db.all('select sky_x as x, sky_y as y from topics where account_id = ? and sky_x is not null', accountId)
    for (const t of unplaced) {
      const region = db.get('select sky_cx as cx, sky_cy as cy, sky_r as r from subjects where id = ?', t.subject_id)
      const at = placeStar(region, taken, t.id)
      taken.push(at)
      db.run('update topics set sky_x = ?, sky_y = ? where id = ?', at.x, at.y, t.id)
    }
  })
}

// A subject's exam date is the day of its next exam (not coursework) in the account's copy of Tidal's exams.
function subjectsOf(accountId, at = now()) {
  ensureSky(accountId)
  const next = new Map(db.all(`select subject_id, min(at) as at from exams where account_id = ? and kind = 'exam' and at >= ?
    group by subject_id`, accountId, dayStart(at)).map(e => [e.subject_id, e.at]))
  return db.all('select * from subjects where account_id = ? order by code', accountId).map(s => ({
    id: s.id, code: s.code, name: s.name, colour: s.colour, examDate: next.has(s.id) ? localDate(next.get(s.id)) : null,
    gone: Boolean(s.gone), sky: { cx: s.sky_cx, cy: s.sky_cy, r: s.sky_r },
  }))
}

const examOut = e => ({
  id: e.id, subjectId: e.subject_id, kind: e.kind, name: e.name, at: e.at, location: e.location, notes: e.notes, durationMin: e.duration_min,
})

function sourceOut(s, full = true) {
  const content = JSON.parse(s.content)
  const meta = s.kind === 'pdf' ? { slides: content.slides?.length || 0 }
    : s.kind === 'template' ? { prompts: content.prompts?.length || 0 }
    : { blocks: content.blocks?.length || 0 }
  return { id: s.id, subjectId: s.subject_id, kind: s.kind, title: s.title, updated: s.updated, meta, ...(full ? { content } : {}) }
}

function loadTopicHistory(topicId) {
  const sittings = db.all('select * from sittings where topic_id = ? order by started', topicId)
  const rounds = db.all(`select r.* from rounds r join sittings s on s.id = r.sitting_id where s.topic_id = ? order by r.sitting_id, r.n`, topicId)
  const bySitting = new Map()
  for (const r of rounds) {
    if (!bySitting.has(r.sitting_id)) bySitting.set(r.sitting_id, [])
    bySitting.get(r.sitting_id).push(r)
  }
  return { sittings, rounds, bySitting }
}

function topicOut(t, withHistory = false, h = loadTopicHistory(t.id)) {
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

const group = (rows, key) => {
  const m = new Map()
  for (const r of rows) {
    if (!m.has(key(r))) m.set(key(r), [])
    m.get(key(r)).push(r)
  }
  return m
}

// Every topic of an account with its sittings, their rounds and the star they make at `at`, in three queries.
function accountTopics(accountId, at) {
  const sittings = group(db.all('select * from sittings where account_id = ? order by started', accountId), s => s.topic_id)
  const bySitting = group(db.all(`select r.* from rounds r join sittings s on s.id = r.sitting_id where s.account_id = ?
    order by r.sitting_id, r.n`, accountId), r => r.sitting_id)
  return db.all('select * from topics where account_id = ? order by id', accountId).map(t => {
    const rows = sittings.get(t.id) || []
    const timeline = rows.map(s => {
      const rounds = bySitting.get(s.id) || []
      return { seconds: s.seconds, rounds, score: sittingScore(s, rounds) }
    })
    // Shaped for stats.mjs (week, supernovas) and stars.mjs (most urgent), with the rows for the rest.
    return {
      id: t.id, name: t.name, subjectId: t.subject_id, novaSeenAt: t.nova_seen_at, sittings: timeline,
      star: starState(timeline.map(x => x.score), at), t, rows, bySitting,
    }
  })
}

const skyStar = x => ({
  id: x.id, subjectId: x.subjectId, name: x.name, x: x.t.sky_x, y: x.t.sky_y, star: x.star,
  pointCount: JSON.parse(x.t.points).length, rounds: x.sittings.reduce((n, s) => n + s.rounds.length, 0),
})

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

route('GET', '/api/me', (req, res, { account }) => send(res, 200, { account, preview: PREVIEW }), { auth: false })

// The preview's one account, made and given the sample sky the first time anyone signs in.
route('POST', '/api/preview/signin', (req, res) => {
  if (!PREVIEW) throw new HttpError(404, 'Not found')
  const id = db.tx(() => {
    const a = db.get(`select id from accounts where username = 'nathaniel'`)
    const accountId = a ? a.id : Number(db.run(`insert into accounts (username, display_name, created) values ('nathaniel', 'Nathaniel', ?)`, now()).lastInsertRowid)
    if (!db.get('select id from subjects where account_id = ? limit 1', accountId)) seedSample(db, accountId, now())
    return accountId
  })
  startSession(res, id)
  send(res, 200, { ok: true })
}, { auth: false })

route('POST', '/api/signout', (req, res) => {
  const token = readCookie(req, COOKIE)
  if (token) db.run('delete from login_sessions where token = ?', token)
  res.setHeader('Set-Cookie', sessionCookie('', 0))
  send(res, 200, { ok: true })
}, { auth: false })

route('GET', '/api/sky', (req, res, { account }) => {
  const at = now()
  const subjects = subjectsOf(account.id, at)
  send(res, 200, { subjects, stars: accountTopics(account.id, at).map(skyStar) })
})

route('GET', '/api/home', (req, res, { account }) => {
  const at = now()
  const subjects = subjectsOf(account.id, at)
  const topics = accountTopics(account.id, at)
  const stars = topics.map(skyStar)
  const exams = db.all('select * from exams where account_id = ?', account.id).map(examOut)
  const forSuggestions = topics.map(x => ({ id: x.id, subjectId: x.subjectId, name: x.name, stats: topicStats(x.t, x.rows, x.bySitting, at) }))
  send(res, 200, {
    subjects, stars, today: todayLabel(at), nextExam: nextExam(exams, at), bright: brightFigures(stars), ...weekFigures(topics, at),
    novaUnseen: novaUnseen(topics, at), suggestions: suggestions(subjects, forSuggestions),
  })
})

route('GET', '/api/sources', (req, res, { account }) => {
  const rows = db.all('select * from sources where account_id = ? order by updated desc', account.id)
  send(res, 200, { sources: rows.map(s => sourceOut(s, false)), subjects: subjectsOf(account.id) })
})

route('GET', '/api/sources/:id', (req, res, { account, params }) => send(res, 200, sourceOut(own('sources', params.id, account.id))))

function checkSourceContent(kind, content) {
  if (!content || typeof content !== 'object') throw new HttpError(400, 'Missing content')
  if (kind === 'template') {
    if (!Array.isArray(content.prompts) || content.prompts.length > 200) throw new HttpError(400, 'Bad template')
    content.prompts = content.prompts.map(p => ({ prompt: String(p.prompt || '').slice(0, 300), answer: String(p.answer || '').slice(0, 4000) }))
  } else if (kind === 'pdf') {
    if (typeof content.file !== 'string' || !/^[\w-]+\.pdf$/.test(content.file)) throw new HttpError(400, 'Bad file')
    if (!Array.isArray(content.slides) || content.slides.length > 600) throw new HttpError(400, 'Bad slides')
  } else if (kind === 'note') {
    if (!Array.isArray(content.blocks)) throw new HttpError(400, 'Bad note')
  } else throw new HttpError(400, 'Unknown kind')
  return content
}

route('POST', '/api/sources', async (req, res, { account }) => {
  const b = await readJson(req)
  const subject = own('subjects', b.subjectId, account.id)
  const kind = String(b.kind)
  const content = checkSourceContent(kind, b.content)
  const r = db.run('insert into sources (account_id, subject_id, kind, title, content, created, updated) values (?, ?, ?, ?, ?, ?, ?)',
    account.id, subject.id, kind, str(b.title), JSON.stringify(content), now(), now())
  send(res, 201, sourceOut(db.get('select * from sources where id = ?', r.lastInsertRowid)))
})

route('PUT', '/api/sources/:id', async (req, res, { account, params }) => {
  const s = own('sources', params.id, account.id)
  const b = await readJson(req)
  const title = b.title != null ? str(b.title) : s.title
  const content = b.content != null ? JSON.stringify(checkSourceContent(s.kind, b.content)) : s.content
  db.run('update sources set title = ?, content = ?, updated = ? where id = ?', title, content, now(), s.id)
  send(res, 200, sourceOut(db.get('select * from sources where id = ?', s.id)))
})

route('GET', '/api/keyfacts/:subjectId', (req, res, { account, params }) => {
  const subject = own('subjects', params.subjectId, account.id)
  send(res, 200, { facts: keyFacts(account.id, subject.id) })
})

route('POST', '/api/uploads', async (req, res, { account, url }) => {
  const kind = url.searchParams.get('kind')
  const type = req.headers['content-type'] || ''
  const ext = kind === 'pdf' && type === 'application/pdf' ? '.pdf' : kind === 'photo' && type === 'image/jpeg' ? '.jpg' : null
  if (!ext) throw new HttpError(415, 'Only PDFs and JPEG photos')
  const size = Number(req.headers['content-length'] || 0)
  if (!size || size > MAX_UPLOAD) throw new HttpError(413, 'Too large')
  const name = `${account.id}-${randomBytes(12).toString('hex')}${ext}`
  const path = join(FILES, name)
  let seen = 0
  req.on('data', c => { seen += c.length; if (seen > MAX_UPLOAD) req.destroy(new HttpError(413, 'Too large')) })
  try { await pipeline(req, createWriteStream(path)) } catch (e) {
    if (existsSync(path)) unlinkSync(path)
    throw e instanceof HttpError ? e : new HttpError(400, 'Upload failed')
  }
  send(res, 201, { file: name })
})

route('GET', '/api/files/:name', (req, res, { account, params }) => {
  const name = params.name
  if (!/^\d+-[a-f0-9]{24}\.(pdf|jpg)$/.test(name) || !name.startsWith(`${account.id}-`)) throw new HttpError(404, 'Not found')
  const path = join(FILES, name)
  if (!existsSync(path)) throw new HttpError(404, 'Not found')
  res.writeHead(200, {
    'Content-Type': name.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg',
    'Content-Length': statSync(path).size,
    'Cache-Control': 'private, max-age=31536000, immutable',
  })
  createReadStream(path).pipe(res)
})

function checkPoints(points) {
  if (!Array.isArray(points) || !points.length || points.length > 2000) throw new HttpError(400, 'A topic needs at least one point')
  const ids = new Set()
  return points.map(p => {
    const id = String(p.id || '')
    if (!/^[\w-]{1,40}$/.test(id) || ids.has(id)) throw new HttpError(400, 'Bad point id')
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
  const subject = own('subjects', b.subjectId, account.id)
  const source = b.sourceId != null ? own('sources', b.sourceId, account.id) : null
  const sourceKind = source ? source.kind : 'keyfacts'
  const r = db.run(`insert into topics (account_id, subject_id, source_id, source_kind, name, selection, points, created, updated)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?)`, account.id, subject.id, source?.id ?? null, sourceKind, str(b.name, 120),
  JSON.stringify(b.selection ?? null), JSON.stringify(checkPoints(b.points)), now(), now())
  ensureSky(account.id)
  send(res, 201, topicOut(db.get('select * from topics where id = ?', r.lastInsertRowid), true))
})

// The topic with its star now and its life over the last 60 days.
route('GET', '/api/topics/:id', (req, res, { account, params }) => {
  const at = now()
  const t = own('topics', params.id, account.id)
  const source = t.source_id ? db.get('select * from sources where id = ?', t.source_id) : null
  const subject = subjectsOf(account.id, at).find(s => s.id === t.subject_id)
  const h = loadTopicHistory(t.id)
  const scores = h.sittings.map(s => sittingScore(s, h.bySitting.get(s.id) || []))
  send(res, 200, {
    topic: topicOut(t, true, h),
    subject,
    source: source ? sourceOut(source) : null,
    keyFacts: t.source_kind === 'keyfacts' ? keyFacts(account.id, t.subject_id) : null,
    star: starState(scores, at),
    life: lifeLine(scores, at),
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

route('DELETE', '/api/topics/:id', (req, res, { account, params }) => {
  const t = own('topics', params.id, account.id)
  db.run('delete from topics where id = ?', t.id)
  send(res, 200, { ok: true })
})

route('POST', '/api/sittings', async (req, res, { account }) => {
  const b = await readJson(req)
  const t = own('topics', b.topicId, account.id)
  const target = b.target == null ? null : Math.min(100, Math.max(1, int(b.target)))
  const r = db.run('insert into sittings (account_id, topic_id, started, target) values (?, ?, ?, ?)', account.id, t.id, now(), target)
  send(res, 201, { id: Number(r.lastInsertRowid) })
})

route('POST', '/api/sittings/:id/rounds', async (req, res, { account, params }) => {
  const s = own('sittings', params.id, account.id)
  const t = db.get('select points from topics where id = ?', s.topic_id)
  const pointIds = new Set(JSON.parse(t.points).map(p => p.id))
  const b = await readJson(req)
  const kind = ['full', 'missed', 'hints'].includes(b.kind) ? b.kind : null
  const mode = ['typed', 'paper'].includes(b.mode) ? b.mode : null
  if (!kind || !mode) throw new HttpError(400, 'Bad round')
  if (!b.results || typeof b.results !== 'object') throw new HttpError(400, 'Missing results')
  const results = {}
  let got = 0
  for (const [id, v] of Object.entries(b.results)) {
    if (!pointIds.has(id)) continue
    const score = v === 1 || v === 0.5 || v === 0 ? v : 0
    results[id] = score
    got += score
  }
  const total = Object.keys(results).length
  if (!total) throw new HttpError(400, 'No points marked')
  if (kind !== 'missed' && total !== pointIds.size) throw new HttpError(400, 'A full or hint round marks every point')
  const photo = b.photo ? String(b.photo) : null
  if (photo && (!/^\d+-[a-f0-9]{24}\.jpg$/.test(photo) || !photo.startsWith(`${account.id}-`))) throw new HttpError(400, 'Bad photo')
  const n = (db.get('select max(n) as n from rounds where sitting_id = ?', s.id).n || 0) + 1
  db.run(`insert into rounds (sitting_id, n, kind, mode, attempt, photo, results, got, total, created) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    s.id, n, kind, mode, String(b.attempt || '').slice(0, 100_000), photo, JSON.stringify(results), got, total, now())
  db.run('update topics set updated = ? where id = ?', now(), s.topic_id)
  send(res, 201, { n, got, total })
})

// Finishing a sitting says what it did to the star (before and after, healed, first light) and which star needs him next.
route('POST', '/api/sittings/:id/end', async (req, res, { account, params }) => {
  const s = own('sittings', params.id, account.id)
  const b = await readJson(req)
  const seconds = Math.min(int(b.seconds ?? 0), 12 * 3600)
  const ended = now()
  db.run('update sittings set ended = ?, seconds = ? where id = ?', ended, seconds, s.id)
  const h = loadTopicHistory(s.topic_id)
  const scores = new Map(h.sittings.map(x => [x.id, sittingScore(x, h.bySitting.get(x.id) || [])]))
  const { before, after, healed, firstLight } = sittingEffect([...scores.values()], scores.get(s.id))
  const rounds = (h.bySitting.get(s.id) || []).map(r => ({ n: r.n, kind: r.kind, mode: r.mode, got: r.got, total: r.total }))
  const others = accountTopics(account.id, ended).filter(x => x.id !== s.topic_id)
  const next = mostUrgent(others)[0]
  send(res, 200, { before, after, healed, firstLight, seconds, rounds, next: next ? skyStar(next) : null })
})

// Missed points become GetFlashed cards. In the preview they are kept here; live, they go to GetFlashed's internal endpoint.
route('POST', '/api/cards', async (req, res, { account }) => {
  const b = await readJson(req)
  const subject = own('subjects', b.subjectId, account.id)
  if (!Array.isArray(b.cards) || !b.cards.length || b.cards.length > 200) throw new HttpError(400, 'No cards')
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

const server = createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v)
  const url = new URL(req.url, 'http://local')
  try {
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed')
      return serveStatic(req, res, url.pathname)
    }
    // Same-origin writes only: a cross-site form or fetch can't carry the session into a change.
    if (req.method !== 'GET' && req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') {
      throw new HttpError(403, 'Cross-site request')
    }
    for (const r of routes) {
      if (r.method !== req.method) continue
      const m = url.pathname.match(r.re)
      if (!m) continue
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]))
      const account = currentAccount(req)
      if (r.auth && !account) throw new HttpError(401, 'Sign in first')
      return await r.handler(req, res, { account, params, url })
    }
    throw new HttpError(404, 'Not found')
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500
    if (status === 500) console.error(e)
    if (!res.headersSent) send(res, status, { error: status === 500 ? 'Something went wrong' : e.message })
    else res.end()
  }
})

server.listen(PORT, HOST, () => console.log(`blank on http://${HOST}:${PORT}${PREVIEW ? ' (preview)' : ''}`))
