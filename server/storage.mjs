// Room for uploaded files, after the accounts design's rules for Notes (6.2) and GetFlashed (6.3). Each account may keep
// up to its limit in files (BLANK_FILES_LIMIT_BYTES, 1 GB; a sample account BLANK_SAMPLE_FILES_LIMIT_BYTES, 25 MB; the
// admin no limit), and uploads still arriving count too, so two at once can't both slip under it. While the data folder's
// disk has less than BLANK_MIN_FREE_BYTES free (1 GB), nobody but the admin adds files, so the database and everything
// else on that disk keep their room.
import { readdirSync, statSync, statfsSync } from 'node:fs'
import path from 'node:path'
import { isOwnFile } from './accounts.mjs'

const KB = 1024
const MB = 1024 ** 2
const GB = 1024 ** 3
const SHORT_OF_SPACE = "The server is short of space, so new files can't be added right now."

/** A size for a message to a person: 1073741824 is "1 GB", 25 MiB "25 MB", and anything under 1 KB is in bytes. */
export function describeSize(bytes) {
  for (const [unit, size] of [['GB', GB], ['MB', MB], ['KB', KB]]) {
    if (bytes >= size) return `${Number((bytes / size).toFixed(1))} ${unit}`
  }
  return `${bytes} bytes`
}

/**
 * @param {{ filesDir: string, dataDir: string, adminId: string, userLimit?: number, sampleLimit?: number, minFree?: number,
 *   statfs?: (folder: string) => { bavail: number, bsize: number } }} options sizes in bytes; `statfs` is for the tests
 */
export function openStorage({ filesDir, dataDir, adminId, userLimit = GB, sampleLimit = 25 * MB, minFree = GB, statfs = statfsSync }) {
  // Bytes of each account's uploads under way, by account number.
  const arriving = new Map()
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
      const disk = statfs(dataDir)
      return disk.bavail * disk.bsize
    } catch (err) {
      if (!warned) {
        warned = true
        console.error(`The data disk's free space can't be read (${err?.code ?? err?.message}), so it counts as enough.`)
      }
      return Infinity
    }
  }

  return {
    /**
     * Makes room for an upload of `size` bytes by `account` (its row): { release() } to call once the upload is over,
     * kept or not; or { status, refused } with the words to show when there is no room.
     */
    reserve(account, size) {
      if (!account.sample && account.tidal_id === adminId) return { release() {} }
      if (freeBytes() < minFree) return { status: 507, refused: SHORT_OF_SPACE }
      const limit = account.sample ? sampleLimit : userLimit
      const under = arriving.get(account.id) ?? 0
      if (used(account.id) + under + size > limit) {
        const whose = account.sample ? "the sample's" : 'your'
        return { status: 507, refused: `There isn't room for this in ${whose} ${describeSize(limit)} for files.` }
      }
      arriving.set(account.id, under + size)
      let released = false
      return {
        release() {
          if (released) return
          released = true
          const left = (arriving.get(account.id) ?? 0) - size
          if (left > 0) arriving.set(account.id, left)
          else arriving.delete(account.id)
        },
      }
    },
  }
}
