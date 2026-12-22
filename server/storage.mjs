// Uploaded files: room for them, and removing the ones nothing uses any more. Following the rules Notes and GetFlashed
// use. Each account may keep up to its limit in files (BLANK_FILES_LIMIT_BYTES, 1 GB; a sample account
// BLANK_SAMPLE_FILES_LIMIT_BYTES, 10 MB, and at most SAMPLE_FILES of them; the admin no limit), and its uploads still
// arriving count too, so two at once can't both slip under it. Nobody but the admin adds a file that would leave the disk the files go to with less
// than BLANK_MIN_FREE_BYTES free (1 GB), counting everyone's uploads still arriving, so the database and everything else
// on that disk keep their room. Rows are bounded too: at that minimum nobody but the admin saves any change,
// and a sample's rows count against its 10 MB with its files, since anyone with the preview's link can make one: what is
// written into them, and ROW_BYTES for each row of any kind, sittings included.
import { readdirSync, statSync, statfsSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { isOwnFile } from './accounts.mjs'

const KB = 1024
const MB = 1024 ** 2
const GB = 1024 ** 3
const SHORT_OF_SPACE = "The server is short of space, so new files can't be added right now."
const SHORT_FOR_CHANGES = "The server is short of space, so changes can't be saved right now."
const MAKE_ROOM = 'Remove a PDF or a topic with photos to make room.'
const DAY = 24 * 60 * 60 * 1000
// The most files a sample keeps, so tiny ones can't fill the folder.
const SAMPLE_FILES = 200
// The most a sample's rows may take of its room: what a page has to read of them holds up everyone else.
const SAMPLE_ROWS = 3 * MB
/** What a row takes beyond the text written into it (its numbers, keys and indexes), counted for each of a sample's rows. */
export const ROW_BYTES = 100
// A sample's room holds its rows and its files, so either of these makes room (a note can't be removed).
const sampleFull = limit => `There isn't room for this in the sample's ${describeSize(limit)}. Remove a topic or a PDF to make room.`
// An upload's name (accounts.mjs newFileName), with the account's number; and the same with .part while it arrives.
// A note's picture is kept the same way (accounts.mjs pictureFileName).
const UPLOAD = /^(\d+)-[a-f0-9]{24}\.(pdf|jpg|png|gif|webp)$/
const ARRIVING = /^\d+-[a-f0-9]{24}\.(pdf|jpg|png|gif|webp)\.part$/
// The uploads named anywhere in a row's text.
const NAMED = /\d+-[a-f0-9]{24}\.(?:pdf|jpg|png|gif|webp)/g

/** A size for a message to a person: 1073741824 is "1 GB", 25 MiB "25 MB", and anything under 1 KB is in bytes. */
export function describeSize(bytes) {
  for (const [unit, size] of [['GB', GB], ['MB', MB], ['KB', KB]]) {
    if (bytes >= size) return `${Number((bytes / size).toFixed(1))} ${unit}`
  }
  return `${bytes} bytes`
}

/**
 * @param {{ filesDir: string, adminId: string, db?: object, userLimit?: number, sampleLimit?: number, minFree?: number,
 *   statfs?: (folder: string) => { bavail: number, bsize: number } }} options sizes in bytes; `db` (from openDb) is for
 *   removing files; `statfs` is for the tests
 */
export function openStorage({ filesDir, adminId, db, userLimit = GB, sampleLimit = 10 * MB, minFree = GB, statfs = statfsSync }) {
  // Bytes of the uploads under way: each account's, and everyone's together (the admin's included).
  const arriving = new Map()
  let arrivingAll = 0
  let warned = false

  /** The account's files in the folder (another account's never count): how many, and their bytes. */
  function used(accountId) {
    const kept = { files: 0, bytes: 0 }
    let names
    try { names = readdirSync(filesDir) } catch (err) {
      if (err.code === 'ENOENT') return kept
      throw err
    }
    for (const name of names) {
      if (!isOwnFile(name, accountId)) continue
      try {
        kept.bytes += statSync(path.join(filesDir, name)).size
        kept.files += 1
      } catch (err) {
        if (err.code !== 'ENOENT') throw err
      }
    }
    return kept
  }

  // Free space that can't be read counts as plenty, so a quirk of the disk can't stop every upload; the limits still hold.
  function freeBytes() {
    try {
      const disk = statfs(filesDir)
      return disk.bavail * disk.bsize
    } catch (err) {
      if (!warned) {
        warned = true
        console.error(`The free space of the disk the files go to can't be read (${err?.code ?? err?.message}), so it counts as enough.`)
      }
      return Infinity
    }
  }

  const isAdmin = account => Boolean(account) && !account.sample && account.tidal_id === adminId

  /**
   * The bytes of the account's rows: what it has written into them (sources, stars' points, rounds' attempts and marks,
   * cards) and ROW_BYTES for each of those rows and each sitting.
   */
  function rowBytes(accountId) {
    if (!db) return 0
    return db.get(`select
      (select coalesce(sum(octet_length(title) + octet_length(content) + ?), 0) from sources where account_id = ?)
      + (select coalesce(sum(octet_length(name) + octet_length(selection) + octet_length(points) + ?), 0) from topics where account_id = ?)
      + (select count(*) * ? from sittings where account_id = ?)
      + (select coalesce(sum(octet_length(r.attempt) + octet_length(r.results) + ?), 0) from rounds r join sittings s on s.id = r.sitting_id
        where s.account_id = ?)
      + (select coalesce(sum(octet_length(front) + octet_length(back) + ?), 0) from cards where account_id = ?) as n`,
    ROW_BYTES, accountId, ROW_BYTES, accountId, ROW_BYTES, accountId, ROW_BYTES, accountId, ROW_BYTES, accountId).n
  }

  /** Whether any row of the account still names the file: a round's photo, a source (a PDF's file), or a topic's point. */
  function inUse(accountId, name) {
    return Boolean(db.get(`select 1 from rounds r join sittings s on s.id = r.sitting_id where s.account_id = ? and r.photo = ? limit 1`, accountId, name) ||
      db.get('select 1 from sources where account_id = ? and instr(content, ?) > 0 limit 1', accountId, name) ||
      db.get('select 1 from topics where account_id = ? and (instr(points, ?) > 0 or instr(selection, ?) > 0) limit 1', accountId, name, name))
  }

  /** Every upload a row names, gathered in one read of the rows, so a folder of thousands is swept in one pass. A row only
   * ever names its own account's files (each is checked as it is written), so the names alone will do. */
  function allInUse() {
    const names = new Set()
    for (const { photo } of db.raw.prepare('select photo from rounds where photo is not null').iterate()) names.add(photo)
    for (const { text } of db.raw.prepare(`select content as text from sources
      union all select points from topics union all select selection from topics`).iterate()) {
      for (const [name] of text.matchAll(NAMED)) names.add(name)
    }
    return names
  }

  return {
    /**
     * Makes room for an upload of `size` bytes by `account` (its row): { release() } to call once the upload is over,
     * kept or not; or { status, refused } with the words to show when there is no room.
     */
    reserve(account, size) {
      if (!isAdmin(account)) {
        if (freeBytes() - arrivingAll - size < minFree) return { status: 507, refused: SHORT_OF_SPACE }
        const limit = account.sample ? sampleLimit : userLimit
        const { files, bytes } = used(account.id)
        if (account.sample && files >= SAMPLE_FILES) {
          return { status: 507, refused: `The sample can keep up to ${SAMPLE_FILES} files. Remove a topic or a PDF to make room.` }
        }
        const kept = bytes + (account.sample ? rowBytes(account.id) : 0)
        if (kept + (arriving.get(account.id) ?? 0) + size > limit) {
          return { status: 507, refused: account.sample ? sampleFull(limit) : `There isn't room for this in your ${describeSize(limit)} for files. ${MAKE_ROOM}` }
        }
      }
      arriving.set(account.id, (arriving.get(account.id) ?? 0) + size)
      arrivingAll += size
      let released = false
      return {
        release() {
          if (released) return
          released = true
          arrivingAll -= size
          const left = (arriving.get(account.id) ?? 0) - size
          if (left > 0) arriving.set(account.id, left)
          else arriving.delete(account.id)
        },
      }
    },

    /**
     * Before any change to rows, by the admin (`admin`) or anyone else (a visitor too, as when a sample is made): the
     * words to refuse it with (507) while the disk the files go to has no more than its minimum free, or null. Never
     * the admin's.
     */
    roomForChanges(admin) {
      if (admin) return null
      return freeBytes() - arrivingAll < minFree ? SHORT_FOR_CHANGES : null
    },

    /**
     * Before `bytes` more are written into a sample's rows (ROW_BYTES more for each new row): the words to refuse them
     * with (507) when its rows, its files and its uploads arriving would go past its limit, or null. Only a sample's rows
     * are bounded this way.
     */
    roomForRows(account, bytes) {
      if (!account?.sample) return null
      const rows = rowBytes(account.id) + bytes
      if (rows > SAMPLE_ROWS) return `The sample can keep up to ${describeSize(SAMPLE_ROWS)} of notes and topics. Remove a topic to make room.`
      if (rows + used(account.id).bytes + (arriving.get(account.id) ?? 0) <= sampleLimit) return null
      return sampleFull(sampleLimit)
    },

    /**
     * The hourly sweep: removes every upload a day old or more that no row of its account names
     * (a photo taken again, a PDF whose source was never saved, a file a source no longer names) and every .part a day
     * old (an upload a crash cut short). A day gives anything still in use the time to be named. Anything else in the
     * folder is left. Returns how many went.
     */
    removeUnnamed(at) {
      let names
      try { names = readdirSync(filesDir) } catch (err) {
        if (err.code === 'ENOENT') return 0
        throw err
      }
      const failed = err => { if (err.code !== 'ENOENT') console.error(`A file that nothing uses could not be removed (${err.code ?? err.message}).`) }
      const old = names.filter(name => {
        if (!UPLOAD.test(name) && !ARRIVING.test(name)) return false
        try { return statSync(path.join(filesDir, name)).mtimeMs <= at - DAY } catch (err) {
          failed(err)
          return false
        }
      })
      if (!old.length) return 0
      const kept = allInUse()
      let removed = 0
      for (const name of old) {
        if (kept.has(name)) continue
        try {
          unlinkSync(path.join(filesDir, name))
          removed += 1
        } catch (err) { failed(err) }
      }
      return removed
    },

    /**
     * Removes those of `names` that are the account's own files and that no row of the account names any more (call it
     * after the rows that named them are gone). A file that can't be removed is logged and left; returns how many went.
     */
    removeUnused(accountId, names) {
      let removed = 0
      for (const name of new Set(names)) {
        if (!isOwnFile(name, accountId) || inUse(accountId, name)) continue
        try {
          unlinkSync(path.join(filesDir, name))
          removed += 1
        } catch (err) {
          if (err.code !== 'ENOENT') console.error(`A file that nothing uses could not be removed (${err.code ?? err.message}).`)
        }
      }
      return removed
    },
  }
}
