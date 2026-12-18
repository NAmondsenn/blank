// Notes and cards through Tidal (the notes and cards design, 18 December), on the real server as a child process with the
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
  assert.deepEqual(made.json.content.blocks, tidal.notesOf(tidalId)[0].blocks)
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

test("a topic from a note with pictures keeps where each picture is, and gets the picture back as it is read", async () => {
  const copy = (await call('POST', '/notes/n-dijkstra/copy', { subjectId })).json
  const points = [
    { id: 'b1', kind: 'text', heading: 'How it works', text: 'Pick the nearest vertex not yet done.' },
    { id: 'b2', kind: 'whole', heading: 'How it works', text: 'The frontier', image: PNG },
  ]
  const made = await call('POST', '/topics', { subjectId, sourceId: copy.id, name: 'Dijkstra', selection: { note: copy.id, headings: null }, points })
  assert.equal(made.status, 201)
  assert.equal(made.json.points[1].image, PNG)
  const stored = JSON.parse(db.prepare('select points from topics where id = ?').get(made.json.id).points)
  assert.equal(stored[1].image, 'note:2')
  assert.equal((await call('GET', `/topics/${made.json.id}`)).json.topic.points[1].image, PNG)
  // Tidied and saved again, it still keeps only where the picture is.
  assert.equal((await call('PUT', `/topics/${made.json.id}`, { points })).status, 200)
  assert.equal(JSON.parse(db.prepare('select points from topics where id = ?').get(made.json.id).points)[1].image, 'note:2')

  // Key facts: a marked picture is found again in its note.
  const facts = (await call('GET', `/keyfacts/${subjectId}`)).json.facts
  const picture = facts.find(f => f.image)
  assert.equal(picture.image, PNG)
  const fromFacts = await call('POST', '/topics', {
    subjectId, sourceId: null, name: 'Key facts', selection: { keyfacts: subjectId },
    points: [{ id: 'k0', kind: 'whole', heading: 'How it works', text: 'The frontier', image: PNG }, { id: 'k1', kind: 'whole', heading: 'x', text: 'Gone', image: JPEG }],
  })
  assert.equal(fromFacts.status, 201)
  const factPoints = JSON.parse(db.prepare('select points from topics where id = ?').get(fromFacts.json.id).points)
  assert.deepEqual(factPoints.map(p => p.image), [`fact:${picture.key}`, undefined])
  assert.equal((await call('GET', `/topics/${fromFacts.json.id}`)).json.topic.points[0].image, PNG)
  for (const id of [made.json.id, fromFacts.json.id]) await call('DELETE', `/topics/${id}`)
  await call('DELETE', `/sources/${copy.id}`)
})

test('a note may hold pictures: PNG, JPEG, GIF or WebP written into it, up to 40, each caption up to 300 characters', async () => {
  const post = blocks => call('POST', '/sources', { subjectId, kind: 'note', title: 'Pictures', content: { blocks } })
  const ok = await post([{ type: 'image', src: PNG, caption: 'A dot', keyFact: true, width: 3 }, { type: 'image', src: 'data:image/webp;base64,UklGRg==' }])
  assert.equal(ok.status, 201)
  assert.deepEqual(ok.json.content.blocks, [{ type: 'image', src: PNG, caption: 'A dot', keyFact: true }, { type: 'image', src: 'data:image/webp;base64,UklGRg==' }])
  await call('DELETE', `/sources/${ok.json.id}`)
  for (const src of ['data:image/svg+xml;base64,PHN2Zz4=', 'https://example.com/a.png', 'data:image/png,raw', `${PNG}"onerror="x`]) {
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

test("a sample's pictures count against its room like the rest of its rows", async () => {
  const sampleSubject = (await call('GET', '/home', undefined, sample)).json.subjects[0].id
  const big = `data:image/png;base64,${'A'.repeat(3_000_000)}`
  const r = await call('POST', '/sources', { subjectId: sampleSubject, kind: 'note', title: 'Big', content: { blocks: [{ type: 'image', src: big }] } }, sample)
  assert.equal(r.status, 507)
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
  assert.deepEqual(await send(70).then(r => [r.status, r.json]), [502, { error: `50 of the 70 cards reached GetFlashed before it stopped. ${FLASHCARDS_DOWN}` }])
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
