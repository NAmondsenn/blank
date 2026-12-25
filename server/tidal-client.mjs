// The only module that talks to Tidal: one function for each call Blank makes (the README's What Blank asks of
// Tidal lists them). Every call resolves to { status, body }
// whatever Tidal answered, and rejects only when Tidal could not be reached (a network error, a redirect or the timeout),
// so callers can tell "Tidal said no" from "Tidal is down" and act on the first only. What comes back is checked by the
// caller, like anything a browser sends.

import { trimSlashes } from './config.mjs'

const REASONS = ['revoked', 'declined', 'deleted']
// The largest reply read; anything bigger is not a reply Blank can use, and its body is left out. A note from Notes may
// carry up to 12 MB of pictures, written out in base64 (a third more), so its read may be larger.
const MAX_REPLY = 2_000_000
const MAX_NOTE_REPLY = 24_000_000
// The list of notes: up to 2,000 notes, each with its outline's headings.
const MAX_NOTES_REPLY = 8_000_000

/** The reply's text, or null once it passes `limit` bytes (the rest is not read). */
async function textOf(res, limit) {
  if (Number(res.headers.get('content-length')) > limit) {
    await res.body?.cancel()
    return null
  }
  const chunks = []
  let size = 0
  for await (const chunk of res.body ?? []) {
    size += chunk.length
    if (size > limit) return null // leaving the loop early cancels the rest of the body
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * @param {{ url: string, appKey: string, timeoutMs?: number, shortTimeoutMs?: number, aiTimeoutMs?: number }} options
 *   `url` is Tidal over 127.0.0.1 (TIDAL_URL). Study and the timer use the short timeout: a page waits on them, and the
 *   stored copy or carrying on without the timer is better than a slow page. A question for the AI has the long one: just
 *   past the 90 seconds Tidal gives the AI, and less than a proxy in front of Blank waits (Cloudflare, 100 or more).
 */
export function tidalClient({ url, appKey, timeoutMs = 10_000, shortTimeoutMs = 2_000, aiTimeoutMs = 95_000 }) {
  const base = trimSlashes(url)

  async function call(method, path, { grant, body, key = true, timeout = timeoutMs, limit = MAX_REPLY } = {}) {
    const headers = {}
    if (key) headers.Authorization = `Bearer ${appKey}`
    if (grant !== undefined) headers['X-Tidal-Grant'] = grant
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      // A redirect would carry the grant to wherever it points; Tidal's routes never redirect, so one is a failure.
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    })
    // A reply that is not JSON (a proxy's error page) is still a reply: its status counts, its body is null.
    const text = await textOf(res, limit)
    let parsed = null
    try { parsed = text === null ? null : JSON.parse(text) } catch { /* not JSON */ }
    return { status: res.status, body: parsed }
  }

  return {
    /** Swaps the one-time code for the account and a grant. */
    token: (code, codeVerifier) => call('POST', '/internal/connect/token', { body: { code, codeVerifier } }),
    /** The account the grant belongs to (a waiting one included), or Tidal's refusal. */
    account: grant => call('GET', '/internal/account', { grant }),
    /** The accounts Tidal deleted in the last 90 days: { accounts: [{ id, deletedAt }] }. The key only, no grant. */
    deletedAccounts: () => call('GET', '/internal/deleted-accounts'),
    /** Whether Tidal offers Google. Public, so it sends no key. */
    authOptions: () => call('GET', '/api/auth-options', { key: false }),
    /** The account's subjects and exams: { subjects: [{ id, name, color }], exams: [...] }. */
    study: grant => call('GET', '/internal/study/blank', { grant, timeout: shortTimeoutMs }),
    /** Makes the subject `name` in the account's Tidal, or gives back the one of that name: { subject: { id, name, color } }. The
     * normal 10 s: a button press the user waits on, and a timed-out add that Tidal made would wrongly read as not added. */
    addSubject: (grant, name) => call('POST', '/internal/subjects/blank', { grant, body: { name } }),
    /** The account's timer as Blank sees it. */
    timer: grant => call('GET', '/internal/timer?app=blank', { grant, timeout: shortTimeoutMs }),
    /** An action on the timer ({ action, subjectId?, detail? }). The app is always Blank: a body never names another. */
    timerAction: (grant, body) => call('POST', '/internal/timer', { grant, body: { ...body, app: 'blank' }, timeout: shortTimeoutMs }),
    /** The account's notes in Notes, through Tidal: { notes: [{ id, title, notebookId, notebook, updatedAt, headings, subjectId }] }.
     * Tidal asks Notes and gives up on it after 8 seconds, so the normal 10 s here. */
    notesList: grant => call('GET', '/internal/notes/list', { grant, limit: MAX_NOTES_REPLY }),
    /** One note from Notes, through Tidal: { note: { id, title, notebookId, updatedAt, blocks, subjectId } }, or a 404. */
    noteItem: (grant, id) => call('GET', `/internal/notes/item?id=${encodeURIComponent(id)}`, { grant, limit: MAX_NOTE_REPLY }),
    /** Cards for the deck Tidal links to the subject (Tidal's subject id): { added }, or 409 no_deck. Up to 50 at once. */
    sendCards: (grant, subjectId, cards) => call('POST', '/internal/cards', { grant, body: { subjectId, cards } }),
    /** Asks the account's own AI, with the key it keeps in Tidal ({ tier, maxTokens, content: [{ type: 'text', text }] }):
     * { text }, or 409 no_key. */
    ai: (grant, question) => call('POST', '/internal/ai', { grant, body: question, timeout: aiTimeoutMs }),
  }
}

/**
 * Why Tidal ended a grant for good: 'revoked', 'declined' or 'deleted', or null. Only a 403 grant_ended with one of
 * those reasons counts. Anything else (a 401 unknown_grant, a 403 pending, a 5xx, an odd reply) must leave sessions alone.
 */
export function refusalOf(reply) {
  if (reply?.status !== 403 || reply.body?.error !== 'grant_ended') return null
  return REASONS.includes(reply.body.reason) ? reply.body.reason : null
}
