// The server's settings, read once at start-up from the environment (the list is in README.md). A wrong setting throws
// an Error whose message is one line the person running the server can act on; an empty one counts as left out.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))

/** A Tidal account id: a lowercase UUID. Checked before an id from Tidal is stored or looked up. */
export const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const MIN_KEY = 32
const MB = 1024 ** 2
const GB = 1024 ** 3
const given = (env, name) => env[name] ?? ''

/** `url` without its trailing slashes, in one walk back from the end (a pattern such as `/+$` takes the square of a long run). */
export function trimSlashes(url) {
  const text = String(url)
  let end = text.length
  while (end > 0 && text[end - 1] === '/') end--
  return text.slice(0, end)
}

/** A key that is set must be long enough to be a key; an unset one is the feature being off. */
function keyFrom(env, name) {
  const value = given(env, name)
  if (value && value.length < MIN_KEY) throw new Error(`${name} must be at least ${MIN_KEY} characters.`)
  return value
}

/** An http or https address with nothing after it but a path, without its trailing slashes; '' when left out. */
function addressFrom(env, name) {
  const value = given(env, name)
  if (!value) return ''
  let url
  try { url = new URL(value) } catch { url = null }
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || /[?#]/.test(value)) {
    throw new Error(`${name} must be an http or https address with no name, password, query or #, like https://tidal.example.`)
  }
  return trimSlashes(value)
}

function portFrom(env) {
  const value = given(env, 'PORT')
  if (!value) return 8795
  const port = Number(value)
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) throw new Error('PORT must be a whole number from 1 to 65535.')
  return port
}

function previewFrom(env) {
  const value = given(env, 'BLANK_PREVIEW')
  if (value !== '' && value !== '0' && value !== '1') throw new Error('BLANK_PREVIEW must be 1 for the preview, or 0 or left out.')
  return value === '1'
}

/** A number of bytes: digits only (0 included), at most 2^53 - 1. */
function bytesFrom(env, name, fallback) {
  const value = given(env, name)
  if (!value) return fallback
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error(`${name} must be a whole number of bytes, like 1073741824 for 1 GB.`)
  return Number(value)
}

export function readConfig(env) {
  const adminId = given(env, 'TIDAL_ADMIN_ACCOUNT_ID')
  if (!adminId) throw new Error("Set TIDAL_ADMIN_ACCOUNT_ID to the admin's Tidal account id before starting the server.")
  if (!ACCOUNT_ID.test(adminId)) throw new Error('TIDAL_ADMIN_ACCOUNT_ID must be a lowercase UUID.')
  return {
    adminId,
    tidalUrl: addressFrom(env, 'TIDAL_URL'),
    tidalPublicUrl: addressFrom(env, 'TIDAL_PUBLIC_URL'),
    appKey: keyFrom(env, 'TIDAL_APP_KEY'),
    dataDir: path.resolve(given(env, 'BLANK_DATA') || path.join(HERE, '..', 'data')),
    distDir: path.resolve(given(env, 'BLANK_DIST') || path.join(HERE, '..', 'dist')),
    port: portFrom(env),
    host: given(env, 'HOST') || '127.0.0.1',
    preview: previewFrom(env),
    // Room for uploaded files (storage.mjs): each account's, a sample account's, and the free space the data folder's disk
    // keeps for everything else. Settings so that tests can use small numbers.
    filesLimitBytes: bytesFrom(env, 'BLANK_FILES_LIMIT_BYTES', GB),
    sampleFilesLimitBytes: bytesFrom(env, 'BLANK_SAMPLE_FILES_LIMIT_BYTES', 25 * MB),
    minFreeBytes: bytesFrom(env, 'BLANK_MIN_FREE_BYTES', GB),
  }
}
