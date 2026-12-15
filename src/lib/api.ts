export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

async function call<T>(method: string, path: string, body?: unknown, raw?: { type: string; data: Blob }, keepalive = false): Promise<T> {
  const init: RequestInit = { method, credentials: 'same-origin', headers: {}, keepalive }
  if (raw) {
    init.body = raw.data
    ;(init.headers as Record<string, string>)['Content-Type'] = raw.type
  } else if (body !== undefined) {
    init.body = JSON.stringify(body)
    ;(init.headers as Record<string, string>)['Content-Type'] = 'application/json'
  }
  const res = await fetch(path, init)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, data.error || 'Something went wrong')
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
