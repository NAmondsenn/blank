// Who has signed in to Blank, and the sign-in sessions of their devices, kept in Blank's database (db.mjs).
//
// accounts: a row for each Tidal account that has signed in (tidal_id, its lowercase UUID) and for each of the preview's
// sample accounts (sample = 1, no Tidal id). Its integer id is what every other table and every uploaded file's name
// refers to, and is never given out twice. `grant` is the newest grant Tidal gave Blank for the account: with Blank's
// key (and neither alone) it lets Blank ask Tidal about that account and no other. The status (pending, approved,
// declined) is Tidal's. Whether an account is the admin is Blank's own setting, TIDAL_ADMIN_ACCOUNT_ID, never Tidal's word.
//
// sessions: a row for each signed-in device, holding only the SHA-256 of its token; the token itself exists only in the
// browser's cookie. Every sign-in makes a new token (one that came with the request is never reused), so a token planted
// in someone's browser is never the one they end up with.
import crypto from 'node:crypto'
import { readdirSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { ACCOUNT_ID } from './config.mjs'
import { refusalOf } from './tidal-client.mjs'
import { logOnce } from './log.mjs'

export const SESSION_DAYS = 90
const DAY = 24 * 60 * 60 * 1000
const SESSION_MS = SESSION_DAYS * DAY
// A session's last_seen moves forward at most once a day, which is also when its cookie is renewed.
const SLIDE_AFTER = DAY
const KEEP_SESSIONS = 50
// Tidal is asked about an account at most this often.
const CHECK_EVERY = 60_000
/** A sample account lasts a day from when it was made. */
export const SAMPLE_LIFE_MS = DAY
const STATUSES = new Set(['pending', 'approved', 'declined'])
const ROLES = new Set(['admin', 'user'])
const NAME_MAX = 200
// An uploaded file's name: the account's number, 24 random hex characters and the kind. Made by newFileName and checked by
// isOwnFile, the one check for every place that takes a file name. A picture in a note is a file too, named the same way
// from the start of its bytes' SHA-256 (pictureFileName), so the same picture is kept once and a name never changes what
// it shows: .png, .jpg, .gif or .webp.
const FILE_NAME = /^\d+-[a-f0-9]{24}\.(pdf|jpg|png|gif|webp)$/

/** A name for a new upload of the account, of the kind `ext` ('.pdf' or '.jpg'). */
export const newFileName = (accountId, ext) => `${accountId}-${crypto.randomBytes(12).toString('hex')}${ext}`

/** The name of a note's picture of the account: its bytes' SHA-256, cut to 24 hex characters, and the kind ('.png'...). */
export const pictureFileName = (accountId, bytes, ext) => `${accountId}-${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 24)}${ext}`

/**
 * Whether `name` is one of the account's uploaded files, and of the kind `ext` ('.pdf' or '.jpg') when one is given:
 * for serving, a PDF source, a round's photo, and removing an account's files.
 */
export const isOwnFile = (name, accountId, ext) =>
  typeof name === 'string' && FILE_NAME.test(name) && name.startsWith(`${accountId}-`) && (ext === undefined || name.endsWith(ext))

/** The hash a session is kept by. */
export const sha = token => crypto.createHash('sha256').update(token).digest('hex')

/** What a good `account` from Tidal looks like, or null. Anything else is refused, so nothing odd is stored or shown. */
export function checkedAccount(account) {
  if (!account || typeof account !== 'object') return null
  const { id, username, displayName, status, role } = account
  if (typeof id !== 'string' || !ACCOUNT_ID.test(id)) return null
  if (typeof username !== 'string' || typeof displayName !== 'string') return null
  if (username.length > NAME_MAX || displayName.length > NAME_MAX) return null
  if (!STATUSES.has(status) || !ROLES.has(role)) return null
  return { id, username, displayName, status, role }
}

/**
 * @param {object} db the handle from openDb
 * @param {{ adminId: string, client?: object, filesDir: string, preview?: boolean, now?: () => number }} options `client` is
 *   the Tidal client (checkStatus uses it); `filesDir` holds the uploaded files; sample accounts work only when `preview`
 */
export function openAccounts(db, { adminId, client, filesDir, preview = false, now = Date.now }) {
  // Checks with Tidal under way, by account, and the last reason one was logged for (so a long outage is one line).
  const checks = new Map()
  const log = logOnce()

  const byId = id => (Number.isSafeInteger(id) ? db.get('select * from accounts where id = ?', id) : undefined)

  /**
   * The grant Blank may use to ask Tidal about the account (`row`): a Tidal account, not a sample, whose access has not
   * ended, and approved unless `pending` allows a waiting one too (the status check, which is how it hears of approval).
   * Null for any other.
   */
  function tidalGrant(row, { pending = false } = {}) {
    if (!row || row.sample || !row.tidal_id || !row.grant || row.ended_reason) return null
    return row.status === 'approved' || (pending && row.status === 'pending') ? row.grant : null
  }

  // Whether the account can be used now: a Tidal account whose access has not ended, or a sample account within its day
  // while the server runs as the preview.
  function usable(row, at) {
    if (!row || row.ended_reason) return false
    if (row.sample) return preview && at - row.created < SAMPLE_LIFE_MS
    return Boolean(row.tidal_id)
  }

  /** A new session for the account; returns its token. The account's newest 50 sessions stay. */
  function addSession(accountId, at) {
    const token = crypto.randomBytes(32).toString('base64url')
    db.run('insert into sessions (hash, account_id, created, last_seen) values (?, ?, ?, ?)', sha(token), accountId, at, at)
    db.run(`delete from sessions where account_id = ? and rowid not in
      (select rowid from sessions where account_id = ? order by created desc, rowid desc limit ${KEEP_SESSIONS})`, accountId, accountId)
    return token
  }

  /** The account's uploaded files, by name. */
  function filesOf(id) {
    let names
    try { names = readdirSync(filesDir) } catch (err) {
      if (err.code === 'ENOENT') return []
      throw err
    }
    return names.filter(name => isOwnFile(name, id))
  }

  async function check(row) {
    const { id, grant } = row
    // Counted as a check whatever happens, so a Tidal that is down is asked again in a minute, not at every request.
    db.run('update accounts set checked_at = ? where id = ?', now(), id)
    let reply
    try {
      reply = await client.account(grant)
    } catch (err) {
      log.note(id, `Tidal could not be reached to check an account (${err?.name ?? 'error'}); its sessions go on.`, 'unreachable')
      return
    }
    // The account may have signed in again (a new grant), ended or gone while Tidal was answering: that answer is about the old grant.
    const current = byId(id)
    if (!current || current.grant !== grant || current.ended_reason) return
    if (self.endIfRefused(id, grant, reply)) {
      log.clear(id)
      return
    }
    const account = reply?.status === 200 ? checkedAccount(reply.body?.account) : null
    // A 200 that names another account, or a declined one (that is a refusal's job), is not believed.
    if (!account || account.id !== current.tidal_id || account.status === 'declined') {
      log.note(id, `Tidal answered an account check with something unexpected (${reply?.status}); nothing was changed.`, `odd ${reply?.status}`)
      return
    }
    log.clear(id)
    db.run('update accounts set username = ?, display_name = ?, status = ?, role = ? where id = ? and "grant" = ?',
      account.username, account.displayName, account.status, account.role, id, grant)
  }

  const self = {
    get: byId,
    byTidalId: tidalId => db.get('select * from accounts where tidal_id = ?', tidalId),

    /** Keeps the account Tidal sent and its grant, and starts a session for this device; returns the session's token. */
    signedIn({ account, grant }) {
      if (typeof account?.id !== 'string' || !ACCOUNT_ID.test(account.id)) throw new TypeError('The account id is not a lowercase UUID.')
      if (!STATUSES.has(account.status)) throw new TypeError('The account status is not known.')
      const role = ROLES.has(account.role) ? account.role : 'user'
      const at = now()
      // The token reply is the sign-in check, so the account counts as checked now.
      return db.tx(() => {
        const existing = db.get('select id from accounts where tidal_id = ?', account.id)
        let id = existing?.id
        if (id) {
          db.run(`update accounts set username = ?, display_name = ?, status = ?, role = ?, "grant" = ?, checked_at = ?,
            ended_reason = null, ended_at = null, deleted_at = null where id = ?`,
          String(account.username), String(account.displayName), account.status, role, grant, at, id)
        } else {
          id = Number(db.run(`insert into accounts (tidal_id, sample, username, display_name, status, role, "grant", checked_at, created)
            values (?, 0, ?, ?, ?, ?, ?, ?, ?)`, account.id, String(account.username), String(account.displayName), account.status, role, grant, at, at).lastInsertRowid)
        }
        return addSession(id, at)
      })
    },

    /** A new sample account, given its data by `seed(id, at)`, with a session for this device; returns the session's token. */
    startSample(seed) {
      const at = now()
      return db.tx(() => {
        const id = Number(db.run(`insert into accounts (tidal_id, sample, username, display_name, status, role, created)
          values (null, 1, 'sample', 'Sample', 'approved', 'user', ?)`, at).lastInsertRowid)
        seed(id, at)
        return addSession(id, at)
      })
    },

    /** How many sample accounts there are, run out or not. */
    sampleCount: () => db.get('select count(*) as n from accounts where sample = 1').n,

    /**
     * Whose this token is: { account (the row), slide }, or null. `slide` is true when the session was last seen over a
     * day ago (now moved forward), so its cookie should be renewed. A session over 90 days old is removed.
     */
    session(token) {
      if (typeof token !== 'string' || token === '') return null
      const hash = sha(token)
      const found = db.get('select account_id, last_seen from sessions where hash = ?', hash)
      if (!found) return null
      const at = now()
      const row = byId(found.account_id)
      if (!usable(row, at)) return null
      if (at - found.last_seen > SESSION_MS) {
        db.run('delete from sessions where hash = ?', hash)
        return null
      }
      let slide = false
      if (at - found.last_seen > SLIDE_AFTER) {
        db.run('update sessions set last_seen = ? where hash = ?', at, hash)
        slide = true
      }
      return { account: row, slide }
    },

    /** Ends one device's session. */
    endSession(token) {
      if (typeof token === 'string' && token !== '') db.run('delete from sessions where hash = ?', sha(token))
    },

    tidalGrant,

    /**
     * Whether Tidal's reply to a call made with `grant` says the grant has ended (revoked, declined or deleted). If so, and
     * the account still holds that grant, it is signed out on every device. An answer about an older grant (the account has
     * signed in again since) signs nobody out. Every call to Tidal for an account goes through here.
     */
    endIfRefused(id, grant, reply) {
      const reason = refusalOf(reply)
      if (!reason) return false
      const row = byId(id)
      if (row && row.grant === grant && !row.ended_reason) {
        console.log(`Tidal ended an account's access (${reason}); its sessions are signed out.`)
        self.endAccount(id, reason)
      }
      return true
    },

    /** Tidal has ended this account's grant: every session of it ends, and the row says why until it signs in again. */
    endAccount(id, reason) {
      db.tx(() => {
        db.run(`update accounts set "grant" = null, ended_reason = ?, ended_at = ?,
          status = case when ? = 'declined' then 'declined' else status end where id = ?`, reason, now(), reason, id)
        db.run('delete from sessions where account_id = ?', id)
      })
    },

    /** Tidal lists the account as deleted (at `deletedAt`): it is signed out, and its data waits for the sweep. */
    markDeleted(id, deletedAt) {
      db.tx(() => {
        db.run(`update accounts set deleted_at = ?, "grant" = null, ended_reason = coalesce(ended_reason, 'deleted'),
          ended_at = coalesce(ended_at, ?) where id = ?`, deletedAt, now(), id)
        db.run('delete from sessions where account_id = ?', id)
      })
    },

    /**
     * Removes the account and everything of it: its rows in every table (through the database's cascades) and its uploaded
     * files. It is signed out first, so nothing new is written for it while its files go; an upload already under way
     * removes its own file when it finds the account is no longer live. A file that cannot be removed throws, and the
     * account stays (signed out) for the next try. Never the admin's. Returns whether there was an account to remove.
     */
    removeAccount(id) {
      const row = byId(id)
      if (!row) return false
      if (!row.sample && row.tidal_id === adminId) throw new Error("The admin's data is never removed.")
      db.tx(() => {
        db.run(`update accounts set "grant" = null, ended_reason = coalesce(ended_reason, 'removed'), ended_at = coalesce(ended_at, ?)
          where id = ?`, now(), id)
        db.run('delete from sessions where account_id = ?', id)
      })
      for (const name of filesOf(id)) {
        try { unlinkSync(path.join(filesDir, name)) } catch (err) {
          if (err.code !== 'ENOENT') throw err
        }
      }
      db.run('delete from accounts where id = ?', id)
      return true
    },

    /** The sample accounts made a day or more before `at`. */
    expiredSamples: at => db.all('select id from accounts where sample = 1 and created <= ? order by id', at - SAMPLE_LIFE_MS).map(r => r.id),

    /** Whether anything may still be written for the account: it is there, its access has not ended, and a sample is within its day. */
    live: id => usable(byId(id), now()),

    /**
     * Asks Tidal about the account (key and grant), at most once a minute and one call at a time. A 200 updates the names,
     * status and role; only an explicit refusal (revoked, declined, deleted) ends the sessions. A network error, a timeout,
     * a 5xx, a 401, a 403 pending or anything odd changes nothing but the time of the check, so Tidal being down never
     * signs anyone out. Sample accounts are never asked about. Never rejects; resolves when the check is over.
     */
    checkStatus(id) {
      const running = checks.get(id)
      if (running) return running
      const row = byId(id)
      if (!tidalGrant(row, { pending: true })) return Promise.resolve()
      if (now() - (row.checked_at ?? 0) < CHECK_EVERY) return Promise.resolve()
      // A failed write must not become an unhandled rejection: most callers do not wait for the check.
      const job = check(row)
        .catch(err => console.error(`The status of an account could not be saved (${err?.code ?? err?.message}).`))
        .finally(() => checks.delete(id))
      checks.set(id, job)
      return job
    },

    /** The account as the page may see it (type Me's account): never the grant. A sample account's id is sample-<number>. */
    publicAccount(row) {
      return {
        id: row.sample ? `sample-${row.id}` : row.tidal_id,
        username: row.username,
        displayName: row.display_name,
        status: row.status,
        role: !row.sample && row.tidal_id === adminId ? 'admin' : 'user',
      }
    },
  }
  return self
}
