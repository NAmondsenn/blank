// Notes and cards through Tidal, on the real server as a child process with the
// fake Tidal: a Tidal account's notes from Notes (the list, one note, a copy kept as a note source and refreshed), notes
// that hold pictures, and missed points sent to GetFlashed as cards. The sample account never asks Tidal: it has no notes
// from Notes and keeps its cards here, as before.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeTidal } from './testing/fake-tidal.mjs'
import { startBlank, signInAs, sampleSignIn, api } from './testing/rig.mjs'
import './testing/warnings.mjs'

process.env.TZ = 'Europe/London'

const NOTES_SAMPLE = 'Sign in with Tidal to use your notes from Notes.'
const NOTE_GONE = "That note isn't in Notes any more. It may have been deleted or moved to the bin."
const NOTES_ONLY = "A note from Notes can't be edited in Blank. Refresh it from Notes instead."
const TIDAL_DOWN = "Tidal can't be reached right now. Try again in a minute."
const NO_DECK = 'This subject has no GetFlashed deck yet. Open GetFlashed once so Tidal can make one, then send again.'
const FLASHCARDS_DOWN = 'GetFlashed could not be reached. Try again in a minute.'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ=='
const WEBP = `data:image/webp;base64,${Buffer.from('RIFF\0\0\0\0WEBPVP8 ').toString('base64')}`
/** A PNG of about `bytes` bytes (its first bytes are a PNG's, the rest `fill`), as a data: address. */
const bigPng = (bytes, fill = 0) => `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(bytes, fill)]).toString('base64')}`
/** A kept picture's address: /api/files/<the account's number>-<24 hex>.<kind>. */
const KEPT = /^\/api\/files\/\d+-[a-f0-9]{24}\.(png|jpg|gif|webp)$/
/** The blocks with each picture's address made a pattern's match (true), to compare with what Notes sent. */
const pictureless = blocks => blocks.map(b => (b.type === 'image' ? { ...b, src: KEPT.test(b.src) || b.src.startsWith('data:') } : b))

let tidal
let blank
let db
let tidalId // the Tidal account's id in the fake
let cookie // its session here
let sample // the sample account's session
let algorithms // Tidal's subject ids
let security
let subjectId // Blank's number for the algorithms subject

const call = (method, route, body, as = cookie) => api(blank, as, method, route, body)
const cardsOf = n => Array.from({ length: n }, (_, i) => ({ front: `Front ${i}`, back: `Back ${i}` }))

before(async () => {
  tidal = await startFakeTidal()
  // The sample's room is 2 MB here, so a note with a large picture can fill it.
  blank = await startBlank({ BLANK_PREVIEW: '1', BLANK_SAMPLE_FILES_LIMIT_BYTES: String(2 * 1024 * 1024) }, { tidal })
  db = await blank.db()
  tidalId = tidal.addAccount().id
  algorithms = tidal.addSubject(tidalId, { name: 'CSC2032 Algorithms' }).id
  security = tidal.addSubject(tidalId, { name: 'CSC2031 Security' }).id
  cookie = await signInAs(blank, tidal, tidalId)
  const { subjects } = (await call('GET', '/home')).json
  subjectId = subjects.find(s => s.code === 'CSC2032').id
  sample = await sampleSignIn(blank)
  const notes = tidal.notesOf(tidalId)
  notes.push(
    {
      id: 'n-dijkstra', title: 'Dijkstra', notebookId: 'nb-1', notebook: 'Algorithms', updatedAt: 1000, subjectId: algorithms,
      blocks: [
        { type: 'heading', level: 1, text: 'How it works' },
        { type: 'para', text: 'Pick the nearest vertex not yet done.', keyFact: true },
        { type: 'image', src: PNG, caption: 'The frontier', keyFact: true },
        { type: 'heading', level: 2, text: 'Cost' },
        { type: 'bullet', depth: 1, text: 'O(E log V) with a heap.' },
      ],
    },
    {
      id: 'n-xss', title: 'Cross-site scripting', notebookId: 'nb-2', notebook: 'Security', updatedAt: 900, subjectId: security,
      blocks: [{ type: 'para', text: 'Escape output.' }],
    },
    { id: 'n-loose', title: '', notebookId: 'nb-3', notebook: 'Scraps', updatedAt: '2026-12-01T10:00:00.000Z', subjectId: null, blocks: [] },
  )
})

after(async () => {
  await blank?.stop()
  await tidal?.close()
})

test('the sample has no notes from Notes, and is told how to get them; Tidal is never asked', async () => {
  const before = tidal.seen.length
  for (const [method, route, body] of [['GET', '/notes'], ['GET', '/notes/n-dijkstra'], ['POST', '/notes/n-dijkstra/copy', { subjectId: 1 }]]) {
    const r = await call(method, route, body, sample)
    assert.deepEqual([r.status, r.json], [404, { error: NOTES_SAMPLE }], route)
  }
  assert.equal(tidal.seen.length, before)
})

test("the list: each note with its notebook, headings and the subject Tidal links it to (Blank's number), newest first", async () => {
  const r = await call('GET', '/notes')
  assert.equal(r.status, 200)
  assert.deepEqual(r.json.notes.map(n => [n.id, n.title, n.notebook, n.subjectId]), [
    ['n-dijkstra', 'Dijkstra', 'Algorithms', subjectId],
    ['n-xss', 'Cross-site scripting', 'Security', (await call('GET', '/home')).json.subjects.find(s => s.code === 'CSC2031').id],
    ['n-loose', 'Untitled note', 'Scraps', null],
  ])
  assert.deepEqual(r.json.notes[0].headings, [{ level: 1, text: 'How it works' }, { level: 2, text: 'Cost' }])
  assert.equal(r.json.notes[2].updatedAt, '2026-12-01T10:00:00.000Z')
  const asked = tidal.seen.filter(x => x.path === '/internal/notes/list').at(-1)
  assert.ok(asked.headers['x-tidal-grant'], 'the grant is sent')
})

test('a note: its blocks as Blank keeps them, pictures Blank cannot show and odd blocks left out, long lines cut', async () => {
  tidal.notesOf(tidalId).push({
    id: 'n-odd', title: 'Odd', notebookId: 'nb-1', notebook: 'Algorithms', updatedAt: 5, subjectId: algorithms,
    blocks: [
      { type: 'image', src: 'data:image/svg+xml;base64,PHN2Zz4=' },
      { type: 'image', src: 'https://example.com/x.png' },
      { type: 'image', src: JPEG, caption: 'c'.repeat(400), onload: 'x' },
      { type: 'table', text: 'nope' },
      { type: 'para', text: 'x'.repeat(5000) },
      null,
    ],
  })
  const r = await call('GET', '/notes/n-odd')
  assert.equal(r.status, 200)
  assert.deepEqual(r.json.note.blocks, [{ type: 'image', src: JPEG, caption: 'c'.repeat(300) }, { type: 'para', text: 'x'.repeat(4000) }])
  assert.equal(r.json.note.subjectId, subjectId)
  const whole = (await call('GET', '/notes/n-dijkstra')).json.note
  assert.deepEqual(whole.blocks, tidal.notesOf(tidalId)[0].blocks)
  assert.deepEqual([whole.id, whole.title, whole.updatedAt], ['n-dijkstra', 'Dijkstra', 1000])
})

test("Notes' and Tidal's refusals are passed on in plain words", async t => {
  t.after(() => { tidal.notesState = null; tidal.fail = null })
  assert.deepEqual(await call('GET', '/notes/n-missing').then(r => [r.status, r.json]), [404, { error: NOTE_GONE }])
  tidal.notesState = 'unlinked'
  assert.deepEqual(await call('GET', '/notes').then(r => [r.status, r.json]), [503, { error: 'Notes is not linked to Tidal on this server.' }])
  tidal.notesState = 'down'
  assert.deepEqual(await call('GET', '/notes/n-dijkstra').then(r => [r.status, r.json]), [502, { error: 'Notes could not be reached.' }])
  tidal.notesState = null
  tidal.fail = 'network'
  assert.deepEqual(await call('GET', '/notes').then(r => [r.status, r.json]), [502, { error: TIDAL_DOWN }])
  tidal.fail = 500
  assert.deepEqual(await call('GET', '/notes').then(r => [r.status, r.json]), [502, { error: "Notes sent something Blank couldn't read. Try again in a minute." }])
  tidal.fail = null
  // An id that can't be a note's never reaches Tidal.
  const before = tidal.seen.length
  assert.equal((await call('GET', `/notes/${encodeURIComponent('a b/c')}`)).status, 404)
  assert.equal(tidal.seen.length, before)
})

test('a copy of a note from Notes is a note source that says where it came from; it is refreshed, not edited', async () => {
  const made = await call('POST', '/notes/n-dijkstra/copy', { subjectId })
  assert.equal(made.status, 201)
  assert.deepEqual([made.json.kind, made.json.title, made.json.subjectId, made.json.origin, made.json.meta], ['note', 'Dijkstra', subjectId, 'notes', { blocks: 5 }])
  assert.deepEqual(made.json.content.origin, { app: 'notes', id: 'n-dijkstra', updatedAt: 1000 })
  // Its picture is kept as a file, and the note names it by address.
  assert.deepEqual(pictureless(made.json.content.blocks), pictureless(tidal.notesOf(tidalId)[0].blocks))
  assert.match(made.json.content.blocks[2].src, KEPT)
  const picture = await fetch(blank.base + made.json.content.blocks[2].src, { headers: { Cookie: cookie } })
  assert.deepEqual([picture.status, picture.headers.get('content-type'), picture.headers.get('cache-control')], [200, 'image/png', 'no-store'])
  assert.deepEqual(Buffer.from(await picture.arrayBuffer()), Buffer.from(PNG.split(',')[1], 'base64'))
  assert.equal((await fetch(blank.base + made.json.content.blocks[2].src, { headers: { Cookie: sample } })).status, 404, "not another account's")
  // The same note, unchanged, gives back the copy already there.
  const again = await call('POST', '/notes/n-dijkstra/copy', { subjectId })
  assert.deepEqual([again.status, again.json.id], [200, made.json.id])
  const listed = (await call('GET', '/sources')).json.sources.find(s => s.id === made.json.id)
  assert.equal(listed.origin, 'notes')

  // Its lines can't be changed here; its title can.
  const edit = await call('PUT', `/sources/${made.json.id}`, { content: { blocks: [] } })
  assert.deepEqual([edit.status, edit.json], [409, { error: NOTES_ONLY }])

  // Refreshed: what Notes holds now, with the new updatedAt.
  const note = tidal.notesOf(tidalId)[0]
  const kept = structuredClone(note)
  note.title = 'Dijkstra, again'
  note.updatedAt = 2000
  note.blocks = [...note.blocks, { type: 'bullet', depth: 0, text: 'Not for negative edges.' }]
  const fresh = await call('POST', `/sources/${made.json.id}/refresh`, {})
  assert.equal(fresh.status, 200)
  assert.equal(fresh.json.id, made.json.id, 'no topic uses it, so it changes in place')
  assert.deepEqual([fresh.json.title, fresh.json.meta, fresh.json.content.origin], ['Dijkstra, again', { blocks: 6 }, { app: 'notes', id: 'n-dijkstra', updatedAt: 2000 }])
  assert.equal(fresh.json.content.blocks.at(-1).text, 'Not for negative edges.')
  Object.assign(note, kept)

  // Gone from Notes: refreshing says so and keeps the copy.
  const gone = tidal.notesOf(tidalId).splice(0, 1)[0]
  const missing = await call('POST', `/sources/${made.json.id}/refresh`, {})
  assert.deepEqual([missing.status, missing.json], [404, { error: NOTE_GONE }])
  tidal.notesOf(tidalId).unshift(gone)
  assert.equal((await call('GET', `/sources/${made.json.id}`)).json.title, 'Dijkstra, again')

  // A note written in Blank has nothing to refresh from; it is edited instead.
  const written = await call('POST', '/sources', { subjectId, kind: 'note', title: 'Mine', content: { blocks: [{ type: 'bullet', depth: 0, text: 'A' }], origin: { app: 'notes', id: 'n-xss' } } })
  assert.equal(written.json.origin, undefined)
  assert.equal(written.json.content.origin, undefined)
  assert.deepEqual(await call('POST', `/sources/${written.json.id}/refresh`, {}).then(r => [r.status, r.json]), [409, { error: 'Only a note from Notes can be refreshed.' }])
  const changed = await call('PUT', `/sources/${written.json.id}`, { title: 'Mine, changed', content: { blocks: [{ type: 'heading', level: 2, text: 'H' }, { type: 'bullet', depth: 0, text: 'B' }] } })
  assert.deepEqual([changed.status, changed.json.title, changed.json.meta], [200, 'Mine, changed', { blocks: 2 }])
  for (const id of [made.json.id, written.json.id]) assert.equal((await call('DELETE', `/sources/${id}`)).status, 200)
})

test("a copy goes in the subject the person chose, and a removed subject or another account's takes none", async () => {
  const r = await call('POST', '/notes/n-loose/copy', { subjectId: 99999 })
  assert.equal(r.status, 404)
  assert.equal(db.prepare("select count(*) as n from sources where notes_id = 'n-loose'").get().n, 0)
})

test('a topic from a note with pictures names each picture by its address, never its bytes, and keeps it', async () => {
  const copy = (await call('POST', '/notes/n-dijkstra/copy', { subjectId })).json
  const src = copy.content.blocks[2].src
  const points = [
    { id: 'b1', kind: 'text', heading: 'How it works', text: 'Pick the nearest vertex not yet done.' },
    { id: 'b2', kind: 'whole', heading: 'How it works', text: 'The frontier', image: src },
  ]
  const made = await call('POST', '/topics', { subjectId, sourceId: copy.id, name: 'Dijkstra', selection: { note: copy.id, headings: null }, points })
  assert.equal(made.status, 201)
  assert.equal(made.json.points[1].image, src)
  // Bytes sent as a point's picture are never kept.
  const sent = await call('PUT', `/topics/${made.json.id}`, { points: [points[0], { ...points[1], image: PNG }] })
  assert.equal(sent.json.points[1].image, undefined)
  assert.equal((await call('PUT', `/topics/${made.json.id}`, { points })).json.points[1].image, src)
  for (const id of [made.json.id]) await call('DELETE', `/topics/${id}`)
  await call('DELETE', `/sources/${copy.id}`)
})

test('making and tidying a topic from a note of more than 4 MB of pictures sends no picture twice', async () => {
  tidal.notesOf(tidalId).push({
    id: 'n-photos', title: 'Photos', notebookId: 'nb-1', notebook: 'Algorithms', updatedAt: 1, subjectId: algorithms,
    blocks: [
      { type: 'heading', level: 1, text: 'Board' },
      { type: 'image', src: bigPng(2_500_000, 1), caption: 'Left half' },
      { type: 'image', src: bigPng(2_500_000, 2), caption: 'Right half' },
    ],
  })
  const copy = await call('POST', '/notes/n-photos/copy', { subjectId })
  assert.equal(copy.status, 201)
  assert.ok(Buffer.byteLength(JSON.stringify(copy.json)) < 10_000, 'the copy names its pictures, it does not hold them')
  // The points as the page makes them (src/lib/points.ts notePoints): a picture point's image is the block's address.
  const points = copy.json.content.blocks.flatMap((b, i) => (b.type === 'image' ? [{ id: `b${i}`, kind: 'whole', heading: 'Board', text: b.caption, image: b.src }] : []))
  const made = await call('POST', '/topics', { subjectId, sourceId: copy.json.id, name: 'Board', selection: { note: copy.json.id, headings: null }, points })
  assert.equal(made.status, 201)
  const tidied = await call('PUT', `/topics/${made.json.id}`, { points: made.json.points.map(p => ({ ...p, text: `${p.text}, tidied` })) })
  assert.equal(tidied.status, 200)
  assert.deepEqual(tidied.json.points.map(p => p.image), points.map(p => p.image))
  const first = await fetch(blank.base + points[0].image, { headers: { Cookie: cookie } })
  assert.equal(Number(first.headers.get('content-length')), 2_500_008)
  await call('DELETE', `/topics/${made.json.id}`)
  await call('DELETE', `/sources/${copy.json.id}`)
  // Nothing names them now: they go.
  assert.equal((await fetch(blank.base + points[0].image, { headers: { Cookie: cookie } })).status, 404)
})

test('a topic keeps showing what it was made from: a refresh or an edit makes a new note and leaves the old one to its topics', async () => {
  const copy = (await call('POST', '/notes/n-dijkstra/copy', { subjectId })).json
  const picture = copy.content.blocks[2].src
  const topic = (await call('POST', '/topics', {
    subjectId, sourceId: copy.id, name: 'Frontier', selection: { note: copy.id, headings: ['How it works'] },
    points: [{ id: 'b2', kind: 'whole', heading: 'How it works', text: 'The frontier', image: picture }],
  })).json
  const note = tidal.notesOf(tidalId)[0]
  const kept = structuredClone(note)
  // In Notes: a line above the picture, the heading renamed, the picture swapped.
  note.updatedAt = 3000
  note.blocks = [{ type: 'heading', level: 1, text: 'How it works, again' }, { type: 'para', text: 'New line.' }, { type: 'image', src: JPEG, caption: 'Another' }]
  const fresh = await call('POST', `/sources/${copy.id}/refresh`, {})
  assert.equal(fresh.status, 200)
  assert.notEqual(fresh.json.id, copy.id, 'a new note for the new content')
  const listed = (await call('GET', '/sources')).json.sources.filter(s => s.title === 'Dijkstra')
  assert.deepEqual(listed.map(s => s.id), [fresh.json.id], 'only the new one is listed')
  const read = (await call('GET', `/topics/${topic.id}`)).json
  assert.equal(read.source.id, copy.id)
  assert.deepEqual(read.source.content.blocks, copy.content.blocks, 'the topic still shows the note it was made from')
  assert.equal(read.topic.points[0].image, picture)
  assert.equal((await fetch(blank.base + picture, { headers: { Cookie: cookie } })).status, 200)
  // The old copy can't be changed or removed on its own, and takes no new topic.
  assert.equal((await call('PUT', `/sources/${copy.id}`, { title: 'X' })).status, 404)
  assert.equal((await call('DELETE', `/sources/${copy.id}`)).status, 404)
  assert.equal((await call('POST', '/topics', { subjectId, sourceId: copy.id, name: 'N', selection: null, points: [{ id: 'b1', text: 'x' }] })).status, 404)
  // Its last topic gone, the old copy goes, and its picture with it.
  await call('DELETE', `/topics/${topic.id}`)
  assert.equal(db.prepare('select count(*) as n from sources where id = ?').get(copy.id).n, 0)
  assert.equal((await fetch(blank.base + picture, { headers: { Cookie: cookie } })).status, 404)
  await call('DELETE', `/sources/${fresh.json.id}`)
  Object.assign(note, kept)

  // A note written in Blank: an edit while a topic uses it leaves that topic its lines.
  const written = (await call('POST', '/sources', { subjectId, kind: 'note', title: 'Heaps', content: { blocks: [{ type: 'bullet', depth: 0, text: 'A' }, { type: 'bullet', depth: 0, text: 'B' }] } })).json
  const star = (await call('POST', '/topics', { subjectId, sourceId: written.id, name: 'Heaps', selection: { note: written.id, headings: null }, points: [{ id: 'b1', text: 'B' }] })).json
  const edited = await call('PUT', `/sources/${written.id}`, { content: { blocks: [{ type: 'bullet', depth: 0, text: 'New' }, { type: 'bullet', depth: 0, text: 'A' }, { type: 'bullet', depth: 0, text: 'B' }] } })
  assert.notEqual(edited.json.id, written.id)
  assert.deepEqual((await call('GET', `/topics/${star.id}`)).json.source.content.blocks.map(b => b.text), ['A', 'B'])
  // With no topic, an edit changes it in place.
  const again = await call('PUT', `/sources/${edited.json.id}`, { content: { blocks: [{ type: 'bullet', depth: 0, text: 'Only' }] } })
  assert.equal(again.json.id, edited.json.id)
  await call('DELETE', `/topics/${star.id}`)
  await call('DELETE', `/sources/${edited.json.id}`)
})

test('a note in use saved or refreshed with the same blocks stays the same note: no new copy, no new id', async () => {
  const retired = () => db.prepare('select count(*) as n from sources where retired = 1').get().n
  const before = retired()
  const blocks = [{ type: 'bullet', depth: 0, text: 'A' }, { type: 'bullet', depth: 0, text: 'B' }]
  const written = (await call('POST', '/sources', { subjectId, kind: 'note', title: 'Tries', content: { blocks } })).json
  const star = (await call('POST', '/topics', { subjectId, sourceId: written.id, name: 'Tries', selection: { note: written.id, headings: null }, points: [{ id: 'b1', text: 'A' }] })).json
  for (let i = 0; i < 2; i++) {
    const saved = await call('PUT', `/sources/${written.id}`, { title: 'Tries', content: { blocks } })
    assert.deepEqual([saved.status, saved.json.id], [200, written.id])
  }
  assert.equal(retired(), before)

  const copy = (await call('POST', '/notes/n-dijkstra/copy', { subjectId })).json
  const topic = (await call('POST', '/topics', { subjectId, sourceId: copy.id, name: 'Frontier', selection: { note: copy.id, headings: null }, points: [{ id: 'b1', text: 'x' }] })).json
  const note = tidal.notesOf(tidalId)[0]
  const was = note.updatedAt
  // Notes says it changed, but its blocks are the same: the copy takes the new updatedAt in place.
  note.updatedAt = 4000
  const fresh = await call('POST', `/sources/${copy.id}/refresh`, {})
  assert.deepEqual([fresh.status, fresh.json.id], [200, copy.id])
  assert.equal(fresh.json.content.origin.updatedAt, 4000)
  assert.deepEqual(fresh.json.content.blocks, copy.content.blocks)
  assert.equal(retired(), before)
  note.updatedAt = was
  for (const [t, s] of [[star, written], [topic, copy]]) {
    await call('DELETE', `/topics/${t.id}`)
    await call('DELETE', `/sources/${s.id}`)
  }
})

test('a note in use says which topics use it; a key facts topic keeps its pictures whatever happens to the note', async () => {
  const copy = (await call('POST', '/notes/n-dijkstra/copy', { subjectId })).json
  const star = name => call('POST', '/topics', { subjectId, sourceId: copy.id, name, selection: { note: copy.id, headings: null }, points: [{ id: 'b1', text: 'x' }] })
  const ids = []
  for (const name of ['Dijkstra', 'Frontier', 'Relaxing', 'Heaps']) ids.push((await star(name)).json.id)
  assert.deepEqual(await call('DELETE', `/sources/${copy.id}`).then(r => [r.status, r.json]),
    [409, { error: 'This note is used by 4 topics: Dijkstra, Frontier, Heaps and 1 more. Delete those topics first to remove the note.' }])
  for (const id of ids.slice(1)) await call('DELETE', `/topics/${id}`)
  assert.deepEqual((await call('DELETE', `/sources/${copy.id}`)).json,
    { error: 'This note is used by 1 topic: Dijkstra. Delete that topic first to remove the note.' })
  await call('DELETE', `/topics/${ids[0]}`)

  // Key facts: the marked picture is named by address; removing the note leaves the topic its picture.
  const facts = (await call('GET', `/keyfacts/${subjectId}`)).json.facts
  const fact = facts.find(f => f.image)
  assert.match(fact.image, KEPT)
  const fromFacts = (await call('POST', '/topics', {
    subjectId, sourceId: null, name: 'Key facts', selection: { keyfacts: subjectId },
    points: [{ id: 'k0', kind: 'whole', heading: fact.heading, text: 'The frontier', image: fact.image }],
  })).json
  assert.equal((await call('DELETE', `/sources/${copy.id}`)).status, 200)
  const read = (await call('GET', `/topics/${fromFacts.id}`)).json
  assert.equal(read.topic.points[0].image, fact.image)
  assert.equal((await fetch(blank.base + fact.image, { headers: { Cookie: cookie } })).status, 200)
  await call('DELETE', `/topics/${fromFacts.id}`)
  assert.equal((await fetch(blank.base + fact.image, { headers: { Cookie: cookie } })).status, 404)
})

test('copying a note again keeps one copy in the subject: unchanged it is given back, changed it is brought up to date', async () => {
  const first = await call('POST', '/notes/n-xss/copy', { subjectId })
  assert.equal(first.status, 201)
  const note = tidal.notesOf(tidalId).find(n => n.id === 'n-xss')
  note.updatedAt = 950
  note.blocks = [{ type: 'para', text: 'Escape output. Use a content security policy.' }]
  const second = await call('POST', '/notes/n-xss/copy', { subjectId })
  assert.deepEqual([second.status, second.json.id], [200, first.json.id])
  assert.equal(second.json.content.blocks[0].text, 'Escape output. Use a content security policy.')
  assert.equal(second.json.content.origin.updatedAt, 950)
  // Used by a topic, the old copy stays for it and the subject still lists one.
  const star = (await call('POST', '/topics', { subjectId, sourceId: first.json.id, name: 'XSS', selection: null, points: [{ id: 'b0', text: 'x' }] })).json
  note.updatedAt = 960
  note.blocks = [{ type: 'para', text: 'Escape output.' }]
  const third = await call('POST', '/notes/n-xss/copy', { subjectId })
  assert.equal(third.status, 200)
  assert.notEqual(third.json.id, first.json.id)
  assert.equal((await call('GET', '/sources')).json.sources.filter(s => s.title === 'Cross-site scripting').length, 1)
  await call('DELETE', `/topics/${star.id}`)
  await call('DELETE', `/sources/${third.json.id}`)
})

test('a note may hold pictures: PNG, JPEG, GIF or WebP written into it, up to 40, each caption up to 300 characters', async () => {
  const post = blocks => call('POST', '/sources', { subjectId, kind: 'note', title: 'Pictures', content: { blocks } })
  const ok = await post([{ type: 'image', src: PNG, caption: 'A dot', keyFact: true, width: 3 }, { type: 'image', src: WEBP }])
  assert.equal(ok.status, 201)
  assert.deepEqual(pictureless(ok.json.content.blocks), [{ type: 'image', src: true, caption: 'A dot', keyFact: true }, { type: 'image', src: true }])
  assert.match(ok.json.content.blocks[1].src, /\.webp$/)
  // A picture kept already may be sent by its address (an edit sends the note back); another account's may not.
  const back = await call('PUT', `/sources/${ok.json.id}`, { content: { blocks: ok.json.content.blocks } })
  assert.deepEqual(back.json.content.blocks, ok.json.content.blocks)
  await call('DELETE', `/sources/${ok.json.id}`)
  const notMine = ok.json.content.blocks[0].src.replace(/\/(\d+)-/, (_, n) => `/${Number(n) + 1}-`)
  const pngBytes = Buffer.from(PNG.split(',')[1], 'base64')
  for (const src of ['data:image/svg+xml;base64,PHN2Zz4=', 'https://example.com/a.png', 'data:image/png,raw', `${PNG}"onerror="x`, notMine,
    `data:image/png;base64,${Buffer.from('not a picture at all').toString('base64')}`, `data:image/jpeg;base64,${pngBytes.toString('base64')}`]) {
    assert.deepEqual(await post([{ type: 'image', src }]).then(r => [r.status, r.json]), [400, { error: 'That note could not be read.' }], src)
  }
  assert.deepEqual(await post([{ type: 'image', src: PNG, caption: 'c'.repeat(301) }]).then(r => [r.status, r.json]),
    [400, { error: "A picture's caption can be up to 300 characters." }])
  assert.deepEqual(await post(Array.from({ length: 41 }, () => ({ type: 'image', src: PNG }))).then(r => [r.status, r.json]),
    [400, { error: 'A note can hold up to 40 pictures.' }])
  const most = await post(Array.from({ length: 40 }, () => ({ type: 'image', src: PNG })))
  assert.equal(most.status, 201)
  await call('DELETE', `/sources/${most.json.id}`)
})

test("a sample's pictures count against its room with its files and rows", async () => {
  const sampleSubject = (await call('GET', '/home', undefined, sample)).json.subjects[0].id
  const note = fill => call('POST', '/sources', { subjectId: sampleSubject, kind: 'note', title: 'Big', content: { blocks: [{ type: 'image', src: bigPng(700_000, fill) }] } }, sample)
  for (const fill of [1, 2]) assert.equal((await note(fill)).status, 201)
  const r = await note(3)
  assert.deepEqual([r.status, r.json], [507, { error: "There isn't room for this in the sample's 2 MB. Remove a topic or a PDF to make room." }])
})

test('cards from a Tidal account go through Tidal to the deck it links to the subject, 50 at a time', async t => {
  t.after(() => { tidal.flashcardsState = null; tidal.flashcardsDownAfter = null; tidal.fail = null })
  const send = n => call('POST', '/cards', { subjectId, cards: cardsOf(n) })
  assert.deepEqual(await send(2).then(r => [r.status, r.json]), [409, { error: NO_DECK }])
  const deck = tidal.linkDeck(tidalId, algorithms)
  const r = await send(120)
  assert.deepEqual([r.status, r.json], [201, { sent: 120, deck: 'CSC2032' }])
  assert.equal(tidal.cards.length, 120)
  assert.ok(tidal.cards.every(c => c.deckId === deck && c.accountId === tidalId))
  assert.deepEqual(tidal.seen.filter(x => x.path === '/internal/cards').map(x => x.body.cards.length), [2, 50, 50, 20])
  assert.equal(tidal.seen.filter(x => x.path === '/internal/cards').at(-1).body.subjectId, algorithms)
  // Nothing is kept here.
  assert.equal(db.prepare('select count(*) as n from cards').get().n, 0)

  // GetFlashed stops answering part-way: the sentence says how many went.
  tidal.flashcardsDownAfter = 1
  assert.deepEqual(await send(70).then(r => [r.status, r.json]), [502, { error: `50 of the 70 cards reached GetFlashed before it stopped. ${FLASHCARDS_DOWN}`, sent: 50 }])
  tidal.flashcardsDownAfter = null
  assert.equal(tidal.cards.length, 170)

  tidal.flashcardsState = 'down'
  assert.deepEqual(await send(1).then(r => [r.status, r.json]), [502, { error: FLASHCARDS_DOWN }])
  tidal.flashcardsState = 'unlinked'
  assert.deepEqual(await send(1).then(r => [r.status, r.json]), [503, { error: 'GetFlashed is not linked to Tidal on this server.' }])
  tidal.flashcardsState = null
  tidal.fail = 'network'
  assert.deepEqual(await send(1).then(r => [r.status, r.json]), [502, { error: TIDAL_DOWN }])
})

test("a call's cards stay well under GetFlashed's 1 MB; a grant ended part-way still says how many went", async t => {
  t.after(() => { tidal.beforeCards = null })
  const before = tidal.seen.filter(x => x.path === '/internal/cards').length
  // Each back is 4,000 characters that JSON writes six bytes each: about 24 kB a card.
  const heavy = Array.from({ length: 50 }, (_, i) => ({ front: `F${i}`, back: '\u0001'.repeat(4000) }))
  assert.equal((await call('POST', '/cards', { subjectId, cards: heavy })).status, 201)
  const calls = tidal.seen.filter(x => x.path === '/internal/cards').slice(before)
  assert.ok(calls.length >= 2)
  assert.equal(calls.reduce((n, x) => n + x.body.cards.length, 0), 50)
  for (const x of calls) assert.ok(Buffer.byteLength(JSON.stringify(x.body)) < 1_000_000)

  const other = tidal.addAccount().id
  const subject = tidal.addSubject(other, { name: 'CSC3000 Other' }).id
  tidal.linkDeck(other, subject)
  const session = await signInAs(blank, tidal, other)
  const mine = (await call('GET', '/home', undefined, session)).json.subjects[0].id
  let calls2 = 0
  tidal.beforeCards = () => { if (++calls2 === 2) tidal.endGrants(other, 'revoked') }
  const r = await call('POST', '/cards', { subjectId: mine, cards: cardsOf(60) }, session)
  assert.deepEqual([r.status, r.json], [401, { error: '50 of the 60 cards reached GetFlashed before it stopped. Sign in first.', sent: 50 }])
})

test('a subject deleted in Tidal says so when cards are sent to it', async () => {
  const other = tidal.addAccount().id
  const subject = tidal.addSubject(other, { name: 'CSC3001 Going' }).id
  tidal.linkDeck(other, subject)
  const session = await signInAs(blank, tidal, other)
  const mine = (await call('GET', '/home', undefined, session)).json.subjects[0].id
  tidal.deleteSubject(other, subject)
  const r = await call('POST', '/cards', { subjectId: mine, cards: cardsOf(1) }, session)
  assert.deepEqual([r.status, r.json], [404, { error: 'That subject was removed in Tidal.' }])
})

test('cards a Tidal account kept in Blank before now wait on Tonight, and go to GetFlashed when sent', async t => {
  t.after(() => { tidal.flashcardsState = null; tidal.flashcardsDownAfter = null })
  const other = tidal.addAccount().id
  const kept = tidal.addSubject(other, { name: 'CSC3002 Kept' }).id
  const gone = tidal.addSubject(other, { name: 'CSC3003 Gone' }).id
  const session = await signInAs(blank, tidal, other)
  const subjects = (await call('GET', '/home', undefined, session)).json.subjects
  const me = db.prepare('select id from accounts where tidal_id = ?').get(other).id
  const keptId = subjects.find(s => s.code === 'CSC3002').id
  const goneId = subjects.find(s => s.code === 'CSC3003').id
  const insert = db.prepare('insert into cards (account_id, subject_id, front, back, created) values (?, ?, ?, ?, 1)')
  for (let i = 0; i < 60; i++) insert.run(me, keptId, `Kept ${i}`, 'Back')
  insert.run(me, goneId, 'Gone', 'Back')
  db.prepare('update subjects set gone = 1 where id = ?').run(goneId)
  assert.equal((await call('GET', '/home', undefined, session)).json.cardsWaiting, 60)
  assert.equal((await call('GET', '/home', undefined, sample)).json.cardsWaiting, 0)

  // No deck yet: nothing goes and nothing is lost.
  const none = await call('POST', '/cards/waiting', {}, session)
  assert.deepEqual([none.status, none.json], [409, { error: NO_DECK, sent: 0, left: 60 }])
  tidal.linkDeck(other, kept)
  // GetFlashed stops after the first call: those that went leave Blank, the rest wait.
  tidal.flashcardsDownAfter = 1
  const part = await call('POST', '/cards/waiting', {}, session)
  assert.deepEqual([part.status, part.json], [502, { error: `50 of the waiting cards reached GetFlashed before it stopped. ${FLASHCARDS_DOWN}`, sent: 50, left: 10 }])
  tidal.flashcardsDownAfter = null
  tidal.flashcardsState = null
  const rest = await call('POST', '/cards/waiting', {}, session)
  assert.deepEqual([rest.status, rest.json], [200, { sent: 10, left: 0 }])
  assert.deepEqual(tidal.cards.filter(c => c.accountId === other).map(c => c.front), Array.from({ length: 60 }, (_, i) => `Kept ${i}`))
  // A removed subject's card stays in Blank, not offered.
  assert.equal(db.prepare('select count(*) as n from cards where account_id = ?').get(me).n, 1)
  assert.equal((await call('GET', '/home', undefined, session)).json.cardsWaiting, 0)
  assert.equal((await call('POST', '/cards/waiting', {}, sample)).status, 409)
})

test('the sample keeps its cards here and never asks Tidal', async () => {
  const before = tidal.calls('/internal/cards')
  const sampleSubject = (await call('GET', '/home', undefined, sample)).json.subjects[0]
  const r = await call('POST', '/cards', { subjectId: sampleSubject.id, cards: cardsOf(3) }, sample)
  assert.deepEqual([r.status, r.json], [201, { sent: 3, deck: sampleSubject.code }])
  assert.equal(tidal.calls('/internal/cards'), before)
  assert.equal(db.prepare('select count(*) as n from cards where subject_id = ?').get(sampleSubject.id).n, 3)
})

test('a grant Tidal has ended signs the account out on a notes call', async () => {
  const other = tidal.addAccount().id
  const session = await signInAs(blank, tidal, other)
  tidal.endGrants(other, 'revoked')
  assert.equal((await call('GET', '/notes', undefined, session)).status, 401)
  assert.equal((await call('GET', '/me', undefined, session)).json.account, null)
})
