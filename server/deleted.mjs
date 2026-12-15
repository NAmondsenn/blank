// Accounts whose data goes. Tidal keeps a list of the accounts it deleted for 90 days (section 6.4 of the accounts
// design); Blank asks for it once an hour. From the first sweep that sees an account its sessions here end; seven days
// after Tidal deleted it, its rows and uploaded files go too, so a mistake can still be put right from the backups in
// that week. Only Tidal's explicit list ever deletes a Tidal account's data: a failed call, an odd reply or an id that is
// not a lowercase UUID removes nothing, and the admin's data is never removed. The preview's sample accounts go a day
// after they were made, on the same hourly round, with Tidal never asked.
import { ACCOUNT_ID } from './config.mjs'

export const DELETE_AFTER_MS = 7 * 24 * 60 * 60 * 1000
const DAY = 24 * 60 * 60 * 1000
const FIRST_AFTER_MS = 60_000
const EVERY_MS = 60 * 60 * 1000
// No account was deleted before 2026. A time earlier than that is not a time in milliseconds (a count of seconds, read
// as milliseconds, is January 1970) and would skip the seven days' grace, which could not be undone.
const EARLIEST = Date.UTC(2026, 0, 1)

// Tidal lists an entry for 90 days and the sweep runs hourly, so an entry that needs a line in the log gets one line for
// as long as the server runs, not one an hour.
const noted = new Set()
function noteOnce(key, line) {
  if (noted.has(key)) return
  noted.add(key)
  console.log(line)
}

/**
 * When Tidal deleted the account, in milliseconds (a number of ms or an ISO string), or null for anything that can't be
 * right: not a time, before 2026, or more than a day ahead of this server's clock (a little ahead is clocks differing).
 */
function deletedAtOf(value, now) {
  let ms = null
  if (typeof value === 'number') ms = value
  else if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) ms = Date.parse(value)
  return Number.isFinite(ms) && ms >= EARLIEST && ms <= now + DAY ? ms : null
}

/**
 * Asks Tidal for the deleted accounts and acts on each one that has signed in here: under seven days, it is signed out
 * and its data stays; from seven days, its rows and files go. Returns the Tidal ids whose data was removed.
 *
 * @param {{ client: object, accounts: object, adminId: string, now?: number }} options
 * @returns {Promise<string[]>}
 */
export async function sweepDeletedAccounts({ client, accounts, adminId, now = Date.now() }) {
  let reply
  try {
    reply = await client.deletedAccounts()
  } catch (err) {
    console.log(`Tidal could not be reached for the deleted accounts (${err?.name ?? 'error'}); nothing was removed.`)
    return []
  }
  if (reply?.status !== 200 || !Array.isArray(reply.body?.accounts)) {
    console.log(`Tidal's list of deleted accounts could not be used (${reply?.status}); nothing was removed.`)
    return []
  }
  const removed = []
  for (const item of reply.body.accounts) {
    const id = item?.id
    // Checked before the id is looked up anywhere, so nothing but a Tidal account id can match a row.
    if (typeof id !== 'string' || !ACCOUNT_ID.test(id)) continue
    try {
      // Tidal lists an account for 90 days, so most sweeps meet one that is gone already (or never signed in here):
      // nothing to do, and nothing to say.
      const row = accounts.byTidalId(id)
      if (!row) continue
      const deletedAt = deletedAtOf(item.deletedAt, now)
      if (deletedAt === null) {
        noteOnce(`time ${id}`, `Tidal listed a deleted account (${id}) with a time that can't be right; it was skipped.`)
        continue
      }
      if (id === adminId) {
        noteOnce(`admin ${id}`, "Tidal lists the admin account as deleted; Blank keeps the admin's data.")
        continue
      }
      // Signed out from the first sweep that sees it, and before anything is removed.
      if (row.deleted_at === null) accounts.markDeleted(row.id, deletedAt)
      if (now - deletedAt < DELETE_AFTER_MS) continue
      accounts.removeAccount(row.id)
      removed.push(id)
      console.log(`Removed the data of a deleted account (${id}).`)
    } catch (err) {
      // It stays on the list, so the next hour tries again.
      console.error(`The data of deleted account ${id} could not be removed (${err?.code ?? err?.message}).`)
    }
  }
  return removed
}

/**
 * Removes the sample accounts made a day or more before `now`, with their rows and files. Returns their numbers.
 *
 * @param {{ accounts: object, now?: number }} options
 */
export function sweepSampleAccounts({ accounts, now = Date.now() }) {
  const removed = []
  for (const id of accounts.expiredSamples(now)) {
    try {
      accounts.removeAccount(id)
      removed.push(id)
    } catch (err) {
      console.error(`A sample account could not be removed (${err?.code ?? err?.message}); the next sweep tries again.`)
    }
  }
  if (removed.length) console.log(`Removed ${removed.length} sample account${removed.length === 1 ? '' : 's'} made a day or more ago.`)
  return removed
}

/**
 * Runs `sweep` after `firstMs`, then every `everyMs`, one at a time. The timers never keep the process alive. `what` names
 * the sweep in the log line when one fails. Returns a stop function.
 */
export function repeat(sweep, firstMs, everyMs, what = 'A sweep of accounts') {
  let running = false
  let stopped = false
  const run = async () => {
    if (running || stopped) return
    running = true
    try {
      await sweep()
    } catch (err) {
      console.error(`${what} failed (${err?.message ?? err}).`)
    } finally {
      running = false
    }
  }
  let every = null
  const first = setTimeout(() => {
    run()
    every = setInterval(run, everyMs)
    every.unref()
  }, firstMs)
  first.unref()
  return () => {
    stopped = true
    clearTimeout(first)
    clearInterval(every)
  }
}

/**
 * Sweeps Tidal's deleted accounts a minute after the start and then every hour. `firstMs` and `everyMs` are for the tests.
 *
 * @param {{ client: object, accounts: object, adminId: string, firstMs?: number, everyMs?: number }} ctx
 */
export function startDeletedSweep({ firstMs = FIRST_AFTER_MS, everyMs = EVERY_MS, ...ctx }) {
  return repeat(() => sweepDeletedAccounts(ctx), firstMs, everyMs)
}

/** Sweeps the sample accounts a minute after the start and then every hour. */
export function startSampleSweep({ firstMs = FIRST_AFTER_MS, everyMs = EVERY_MS, accounts }) {
  return repeat(() => sweepSampleAccounts({ accounts }), firstMs, everyMs)
}
