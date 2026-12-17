// Test helpers shared by the server tests: the real Blank server as a child process on a free port with its own data
// folder, and the ways a browser talks to it (signing in through the fake Tidal, the sample sign-in, API calls).
import { spawn } from 'node:child_process'
import net from 'node:net'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_KEY } from './fake-tidal.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const SERVER = path.join(HERE, '..', '..', 'server', 'server.mjs')

/** The admin's Tidal account id in the tests: a fixed lowercase UUID. */
export const ADMIN_ID = '3f2c9a10-7b1e-4d55-9c3a-0a1b2c3d4e5f'

export function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** This process's environment with `env` on top; a value of `undefined` removes a setting. */
function environment(env) {
  const full = { ...process.env, ...env }
  for (const name of Object.keys(full)) if (full[name] === undefined) delete full[name]
  return full
}

// The settings every test server starts from. Old and preview settings never leak in from the machine running the tests.
// The free-disk guard is off unless a test sets it, so how full this machine's disk is can't fail an upload.
function defaults({ tidal, dataDir, distDir, port }) {
  return {
    TIDAL_URL: tidal?.url ?? '',
    TIDAL_PUBLIC_URL: 'http://tidal.test',
    TIDAL_APP_KEY: APP_KEY,
    TIDAL_ADMIN_ACCOUNT_ID: ADMIN_ID,
    BLANK_DATA: dataDir,
    BLANK_DIST: distDir,
    BLANK_PREVIEW: undefined,
    BLANK_INSECURE_COOKIE: undefined,
    BLANK_FILES_LIMIT_BYTES: undefined,
    BLANK_SAMPLE_FILES_LIMIT_BYTES: undefined,
    BLANK_MIN_FREE_BYTES: '0',
    PORT: String(port),
    HOST: '127.0.0.1',
    TZ: 'Europe/London',
  }
}

/**
 * Starts the real server with `env` on top of the test defaults and does not wait for anything: the caller reads
 * `output()` and `exited` (the exit code), or calls `stop()`. For tests of a start that fails.
 */
export async function startBlankRaw(env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blank-raw-'))
  const settings = defaults({ dataDir: path.join(root, 'data'), distDir: path.join(root, 'dist'), port: await freePort() })
  const child = spawn(process.execPath, ['--no-warnings', SERVER], { env: environment({ ...settings, ...env }), stdio: ['ignore', 'pipe', 'pipe'] })
  let text = ''
  child.stdout.on('data', d => (text += d))
  child.stderr.on('data', d => (text += d))
  const exited = new Promise(resolve => child.on('exit', (code, signal) => resolve(code ?? signal)))
  exited.then(() => fs.rmSync(root, { recursive: true, force: true }))
  return { child, output: () => text, exited, stop() { child.kill('SIGTERM'); return exited } }
}

/**
 * Starts the real server on a free port and waits until it listens. `env` goes on top of the defaults. With `dir` the
 * server uses that folder (its `data` and `dist` inside) instead of a new one, so a test can stop it and start it again;
 * `stop({ keep: true })` leaves the folder for that. `db()` opens the server's database alongside it, as a test that
 * looks at or changes rows needs.
 *
 * @param {Record<string, string | undefined>} [env]
 * @param {{ tidal?: { url: string }, dir?: string }} [options] `tidal` is a fake Tidal from startFakeTidal
 */
export async function startBlank(env = {}, { tidal, dir } = {}) {
  const root = dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'blank-test-'))
  const dataDir = path.join(root, 'data')
  const distDir = path.join(root, 'dist')
  fs.mkdirSync(distDir, { recursive: true })
  const port = await freePort()
  const child = spawn(process.execPath, ['--no-warnings', SERVER], {
    env: environment({ ...defaults({ tidal, dataDir, distDir, port }), ...env }),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let text = ''
  child.stdout.on('data', d => (text += d))
  child.stderr.on('data', d => (text += d))
  const exited = new Promise(resolve => child.on('exit', (code, signal) => resolve(code ?? signal)))
  const end = Date.now() + 15_000
  while (!text.includes('blank on')) {
    if ((await Promise.race([exited, sleep(50).then(() => null)])) !== null) throw new Error(`Blank exited early: ${text}`)
    if (Date.now() > end) {
      child.kill('SIGKILL')
      throw new Error(`Blank did not start: ${text}`)
    }
  }
  let sqlite = null
  return {
    base: `http://127.0.0.1:${port}`,
    /** The server's process id, for a test that counts its open files. */
    pid: child.pid,
    dir: root,
    dataDir,
    filesDir: path.join(dataDir, 'files'),
    output: () => text,
    /** The server's database, opened beside it (node:sqlite is loaded only when a test asks). */
    async db() {
      if (!sqlite) {
        const { DatabaseSync } = await import('node:sqlite')
        sqlite = new DatabaseSync(path.join(dataDir, 'blank.db'))
        sqlite.exec('pragma busy_timeout = 3000')
      }
      return sqlite
    },
    async stop({ keep = false } = {}) {
      sqlite?.close()
      sqlite = null
      child.kill('SIGTERM')
      await exited
      if (!keep) fs.rmSync(root, { recursive: true, force: true })
    },
  }
}

/** The `name=value` part of each Set-Cookie header of a reply, by name. */
export const cookiesSet = res => Object.fromEntries(res.headers.getSetCookie().map(line => line.split(';')[0].split(/=(.*)/s).slice(0, 2)))

/** A made-up visitor address for one test's sign-in starts, so tests that share a server do not share a start limit. */
export const visitor = () => `198.18.${crypto.randomInt(256)}.${crypto.randomInt(1, 255)}`

/**
 * Signs `accountId` in the way a browser does: /auth/start, then the code Tidal would have made (the fake's issueCode,
 * bound to the challenge in the redirect), then /auth/callback with the flow cookie. Returns 'blank_session=<token>'.
 */
export async function signInAs(blank, tidal, accountId, { headers = { 'cf-connecting-ip': visitor() } } = {}) {
  const start = await fetch(`${blank.base}/auth/start?via=password`, { redirect: 'manual', headers })
  const to = new URL(start.headers.get('location'))
  const flow = `blank_flow=${cookiesSet(start).blank_flow}`
  const code = tidal.issueCode(accountId, to.searchParams.get('code_challenge'))
  const done = await fetch(`${blank.base}/auth/callback?code=${code}&state=${to.searchParams.get('state')}`, {
    redirect: 'manual',
    headers: { ...headers, Cookie: flow },
  })
  const session = cookiesSet(done).blank_session
  if (!session) throw new Error(`Signing in as ${accountId} did not give a session: ${done.status} ${done.headers.get('location')}`)
  return `blank_session=${session}`
}

/** One call to Blank's API as the holder of `cookie` (or nobody). A body is sent as JSON. */
export async function api(blank, cookie, method, route, body, headers = {}) {
  const res = await fetch(`${blank.base}/api${route}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  return { status: res.status, json, headers: res.headers, text }
}

/** The sample sign-in (preview only) from a made-up visitor address. Returns 'blank_session=<token>'. */
export async function sampleSignIn(blank, cookie) {
  const res = await api(blank, cookie, 'POST', '/preview/sample', {}, { 'cf-connecting-ip': visitor() })
  const session = cookiesSet(res).blank_session
  if (res.status !== 200 || !session) throw new Error(`The sample sign-in did not give a session: ${res.status} ${res.text}`)
  return `blank_session=${session}`
}
