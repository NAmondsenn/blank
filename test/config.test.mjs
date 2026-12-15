// The server's settings: what each one means when it is left out, and the one-line refusal when one is wrong.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readConfig } from '../server/config.mjs'
import { startBlankRaw } from './testing/rig.mjs'
import { quickest } from './testing/timing.mjs'

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const ADMIN = '3f2c9a10-7b1e-4d55-9c3a-0a1b2c3d4e5f'
const GB = 1024 ** 3
const LIMITS = ['BLANK_FILES_LIMIT_BYTES', 'BLANK_SAMPLE_FILES_LIMIT_BYTES', 'BLANK_MIN_FREE_BYTES']

test('left out, the settings mean a local server on 8795 with Tidal off and no preview', () => {
  const config = readConfig({ TIDAL_ADMIN_ACCOUNT_ID: ADMIN })
  assert.equal(config.adminId, ADMIN)
  assert.equal(config.port, 8795)
  assert.equal(config.host, '127.0.0.1')
  assert.equal(config.dataDir, path.join(REPO, 'data'))
  assert.equal(config.distDir, path.join(REPO, 'dist'))
  assert.equal(config.tidalUrl, '')
  assert.equal(config.tidalPublicUrl, '')
  assert.equal(config.appKey, '')
  assert.equal(config.preview, false)
  assert.deepEqual([config.filesLimitBytes, config.sampleFilesLimitBytes, config.minFreeBytes], [GB, 25 * 1024 ** 2, GB])
  // An empty value is the same as one left out.
  const empty = readConfig({ TIDAL_ADMIN_ACCOUNT_ID: ADMIN, BLANK_DATA: '', BLANK_DIST: '', PORT: '', HOST: '', BLANK_PREVIEW: '', ...Object.fromEntries(LIMITS.map(name => [name, ''])) })
  assert.equal(empty.dataDir, path.join(REPO, 'data'))
  assert.equal(empty.distDir, path.join(REPO, 'dist'))
  assert.equal(empty.port, 8795)
  assert.equal(empty.host, '127.0.0.1')
  assert.equal(empty.preview, false)
  assert.deepEqual([empty.filesLimitBytes, empty.sampleFilesLimitBytes, empty.minFreeBytes], [GB, 25 * 1024 ** 2, GB])
})

test('the limits on files are whole numbers of bytes, 0 included', () => {
  const config = readConfig({ TIDAL_ADMIN_ACCOUNT_ID: ADMIN, BLANK_FILES_LIMIT_BYTES: '20', BLANK_SAMPLE_FILES_LIMIT_BYTES: '0', BLANK_MIN_FREE_BYTES: '4096' })
  assert.deepEqual([config.filesLimitBytes, config.sampleFilesLimitBytes, config.minFreeBytes], [20, 0, 4096])
})

test('given, each setting is used, and addresses lose their trailing slashes', () => {
  const config = readConfig({
    TIDAL_ADMIN_ACCOUNT_ID: ADMIN,
    TIDAL_URL: 'http://127.0.0.1:8790/',
    TIDAL_PUBLIC_URL: 'https://tidal.example//',
    TIDAL_APP_KEY: 'k'.repeat(32),
    BLANK_DATA: '/var/lib/blank',
    BLANK_DIST: '/srv/blank/dist',
    PORT: '8797',
    HOST: '0.0.0.0',
    BLANK_PREVIEW: '1',
  })
  assert.equal(config.tidalUrl, 'http://127.0.0.1:8790')
  assert.equal(config.tidalPublicUrl, 'https://tidal.example')
  assert.equal(config.appKey, 'k'.repeat(32))
  assert.equal(config.dataDir, '/var/lib/blank')
  assert.equal(config.distDir, '/srv/blank/dist')
  assert.equal(config.port, 8797)
  assert.equal(config.host, '0.0.0.0')
  assert.equal(config.preview, true)
  assert.equal(readConfig({ TIDAL_ADMIN_ACCOUNT_ID: ADMIN, BLANK_PREVIEW: '0' }).preview, false)
})

test('an address with a long run of slashes inside it is read at once, keeping them; only the trailing ones go', () => {
  const inside = `http://127.0.0.1:8790${'/'.repeat(16_000)}x`
  const settings = { TIDAL_ADMIN_ACCOUNT_ID: ADMIN, TIDAL_URL: inside, TIDAL_PUBLIC_URL: `https://tidal.example${'/'.repeat(16_000)}` }
  const took = quickest(() => readConfig(settings))
  assert.ok(took < 50, `took ${took.toFixed(1)} ms`)
  const config = readConfig(settings)
  assert.equal(config.tidalUrl, inside)
  assert.equal(config.tidalPublicUrl, 'https://tidal.example')
})

test('a wrong setting is refused with one line that names it', () => {
  const cases = [
    [{}, 'TIDAL_ADMIN_ACCOUNT_ID'],
    [{ TIDAL_ADMIN_ACCOUNT_ID: ADMIN.toUpperCase() }, 'TIDAL_ADMIN_ACCOUNT_ID'],
    [{ TIDAL_ADMIN_ACCOUNT_ID: 'nathaniel' }, 'TIDAL_ADMIN_ACCOUNT_ID'],
    [{ TIDAL_ADMIN_ACCOUNT_ID: ` ${ADMIN}` }, 'TIDAL_ADMIN_ACCOUNT_ID'],
    [{ TIDAL_APP_KEY: 'k'.repeat(31) }, 'TIDAL_APP_KEY'],
    [{ PORT: 'http' }, 'PORT'],
    [{ PORT: '0' }, 'PORT'],
    [{ PORT: '65536' }, 'PORT'],
    [{ PORT: '8795.5' }, 'PORT'],
    [{ TIDAL_URL: 'ftp://127.0.0.1:8790' }, 'TIDAL_URL'],
    [{ TIDAL_URL: '127.0.0.1:8790' }, 'TIDAL_URL'],
    [{ TIDAL_PUBLIC_URL: 'javascript:alert(1)' }, 'TIDAL_PUBLIC_URL'],
    [{ TIDAL_PUBLIC_URL: 'https://someone:secret@tidal.example' }, 'TIDAL_PUBLIC_URL'],
    [{ TIDAL_PUBLIC_URL: 'https://tidal.example/?next=x' }, 'TIDAL_PUBLIC_URL'],
    [{ TIDAL_PUBLIC_URL: 'https://tidal.example/#top' }, 'TIDAL_PUBLIC_URL'],
    [{ BLANK_PREVIEW: 'yes' }, 'BLANK_PREVIEW'],
    ...LIMITS.flatMap(name => ['lots', '-1', '1.5', '1e9', ' 20', '0x10', String(2 ** 53)].map(value => [{ [name]: value }, name])),
  ]
  for (const [env, name] of cases) {
    const settings = 'TIDAL_ADMIN_ACCOUNT_ID' in env || Object.keys(env).length === 0 ? env : { TIDAL_ADMIN_ACCOUNT_ID: ADMIN, ...env }
    assert.throws(() => readConfig(settings), err => {
      assert.ok(err.message.includes(name), `${JSON.stringify(env)}: ${err.message}`)
      assert.ok(!err.message.includes('\n'), 'one line')
      return true
    }, JSON.stringify(env))
  }
})

test('the server will not start on a wrong setting: it says why in one line and exits 78', async () => {
  const started = await startBlankRaw({ TIDAL_ADMIN_ACCOUNT_ID: undefined })
  assert.equal(await started.exited, 78)
  const lines = started.output().trim().split('\n')
  assert.equal(lines.length, 1)
  assert.match(lines[0], /TIDAL_ADMIN_ACCOUNT_ID/)
})
