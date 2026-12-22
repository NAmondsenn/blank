/** A call that failed: its status (0 when Blank couldn't be reached) and words fit to show as they are, each line a
 * sentence ending with a full stop (the server words its own so). */
export class ApiError extends Error {
  status: number
  /** The rest of a refusal's reply beside its words (say how many cards went before a send stopped), or null. */
  data: Record<string, unknown> | null
  constructor(status: number, message: string, data: Record<string, unknown> | null = null) {
    super(message)
    this.status = status
    this.data = data
  }
}

/** A number a refusal's reply carried (`sent`, `left`), or 0. */
export const errorCount = (e: unknown, key: string) => {
  const n = e instanceof ApiError ? e.data?.[key] : undefined
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0
}

/** A call that never reached Blank (offline, or the connection dropped), in place of the browser's own words. */
export const UNREACHABLE = "Blank can't be reached. Check your connection and try again."
/** Anything else that went wrong, as the server says a 500. */
export const WENT_WRONG = 'Something went wrong.'

/** An error in words fit to show: a failed call's, or WENT_WRONG for anything else, never a browser's own message. */
export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : WENT_WRONG)

/** Said on the window when Blank answers that nobody is signed in (the session ended in Tidal, or a sample had its day):
 * the app asks who is signed in again (App.tsx). */
export const SIGNED_OUT = 'blank:signed-out'

async function call<T>(method: string, path: string, body?: unknown, raw?: { type: string; data: Blob }, keepalive = false): Promise<T> {
  const init: RequestInit = { method, credentials: 'same-origin', headers: {}, keepalive }
  if (raw) {
    init.body = raw.data
    ;(init.headers as Record<string, string>)['Content-Type'] = raw.type
  } else if (body !== undefined) {
    init.body = JSON.stringify(body)
    ;(init.headers as Record<string, string>)['Content-Type'] = 'application/json'
  }
  let res: Response
  try { res = await fetch(path, init) } catch { throw new ApiError(0, UNREACHABLE) }
  let data: Record<string, unknown> | null = null
  try { data = await res.json() } catch { /* not JSON */ }
  if (res.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new Event(SIGNED_OUT))
  if (!res.ok) {
    const said = typeof data?.error === 'string' && data.error ? data.error : WENT_WRONG
    throw new ApiError(res.status, said, data && typeof data === 'object' && !Array.isArray(data) ? data : null)
  }
  // Blank answers every call with a JSON object: a reply that says all is well but isn't one (a page from a proxy, or an
  // address that reached the page) is no answer, and says what a 500 says.
  if (data === null || typeof data !== 'object') throw new ApiError(res.status, WENT_WRONG)
  return data as T
}

export const api = {
  get: <T>(path: string) => call<T>('GET', path),
  post: <T>(path: string, body?: unknown) => call<T>('POST', path, body ?? {}),
  /** A small post that goes through even as the page is hidden or closed (fetch's keepalive). */
  postKept: <T>(path: string, body: unknown) => call<T>('POST', path, body, undefined, true),
  put: <T>(path: string, body: unknown) => call<T>('PUT', path, body),
  del: <T>(path: string) => call<T>('DELETE', path),
  upload: <T>(path: string, data: Blob, type: string) => call<T>('POST', path, undefined, { type, data }),
}
