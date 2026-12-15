// Uploaded files: room for them, and removing the ones nothing uses any more. After the accounts design's rules for Notes
// (6.2) and GetFlashed (6.3). Each account may keep up to its limit in files (BLANK_FILES_LIMIT_BYTES, 1 GB; a sample
// account BLANK_SAMPLE_FILES_LIMIT_BYTES, 25 MB; the admin no limit), and its uploads still arriving count too, so two at
// once can't both slip under it. Nobody but the admin adds a file that would leave the disk the files go to with less
// than BLANK_MIN_FREE_BYTES free (1 GB), counting everyone's uploads still arriving, so the database and everything else
// on that disk keep their room.
import { readdirSync, statSync, statfsSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { isOwnFile } from './accounts.mjs'

const KB = 1024
const MB = 1024 ** 2
const GB = 1024 ** 3
const SHORT_OF_SPACE = "The server is short of space, so new files can't be added right now."
const MAKE_ROOM = 'Remove a PDF or a star with photos to make room.'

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
export function openStorage({ filesDir, adminId, db, userLimit = GB, sampleLimit = 25 * MB, minFree = GB, statfs = statfsSync }) {
  // Bytes of the uploads under way: each account's, and everyone's together (the admin's included).
  const arriving = new Map()
  let arrivingAll = 0
  let warned = false

  /** The bytes of the account's files in the folder (another account's never count). */
  function used(accountId) {
    let names
    try { names = readdirSync(filesDir) } catch (err) {
      if (err.code === 'ENOENT') return 0
      throw err
    }
    let total = 0
    for (const name of names) {
      if (!isOwnFile(name, accountId)) continue
      try { total += statSync(path.join(filesDir, name)).size } catch (err) {
        if (err.code !== 'ENOENT') throw err
      }
    }
    return total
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

  /** Whether any row of the account still names the file: a round's photo, a source (a PDF's file), or a topic's point. */
  function inUse(accountId, name) {
    return Boolean(db.get(`select 1 from rounds r join sittings s on s.id = r.sitting_id where s.account_id = ? and r.photo = ? limit 1`, accountId, name) ||
      db.get('select 1 from sources where account_id = ? and instr(content, ?) > 0 limit 1', accountId, name) ||
      db.get('select 1 from topics where account_id = ? and (instr(points, ?) > 0 or instr(selection, ?) > 0) limit 1', accountId, name, name))
  }

  return {
    /**
     * Makes room for an upload of `size` bytes by `account` (its row): { release() } to call once the upload is over,
     * kept or not; or { status, refused } with the words to show when there is no room.
     */
    reserve(account, size) {
      const admin = !account.sample && account.tidal_id === adminId
      if (!admin) {
        if (freeBytes() - arrivingAll - size < minFree) return { status: 507, refused: SHORT_OF_SPACE }
        const limit = account.sample ? sampleLimit : userLimit
        if (used(account.id) + (arriving.get(account.id) ?? 0) + size > limit) {
          const whose = account.sample ? "the sample's" : 'your'
          return { status: 507, refused: `There isn't room for this in ${whose} ${describeSize(limit)} for files. ${MAKE_ROOM}` }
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
