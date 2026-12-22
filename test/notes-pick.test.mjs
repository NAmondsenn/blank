// The page's side of notes from Notes and written notes (src/lib/notes.ts, src/lib/points.ts, src/lib/sitting.ts): the
// list's order, finding a note, the link from Notes' "Test me on this" and its heading, the link kept through signing in,
// a written note's lines back for editing, and what a failed send of cards says. They run here with Node's type
// stripping, like test/sky.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { notesInOrder, notesFound, notesLink, headingIn, keepLink, takeLink, KEPT_LINK, KEPT_FOR_MS } from '../src/lib/notes.ts'
import { canEditWritten, writtenBlocks, writtenText } from '../src/lib/points.ts'
import { UNREACHABLE } from '../src/lib/api.ts'
import { afterPartSend, cardsFailedText, MAY_HAVE_GONE, withEdits } from '../src/lib/sitting.ts'

const note = (id, subjectId, title = id, notebook = 'Notebook') => ({ id, title, notebook, updatedAt: 1, headings: [], subjectId })

test("the subject's notes come first, then every other note, each keeping the order Notes gave (newest first)", () => {
  const notes = [note('a', 2), note('b', 1), note('c', null), note('d', 1)]
  const { here, other } = notesInOrder(notes, 1)
  assert.deepEqual(here.map(n => n.id), ['b', 'd'])
  assert.deepEqual(other.map(n => n.id), ['a', 'c'])
  assert.deepEqual(notesInOrder(notes, 9).here, [])
})

test('a note is found by every word given, in its title or its notebook, any case', () => {
  const notes = [note('a', 1, 'Dijkstra', 'Algorithms'), note('b', 1, 'Cross-site scripting', 'Security'), note('c', 1, 'Heaps', 'Algorithms')]
  assert.deepEqual(notesFound(notes, '').map(n => n.id), ['a', 'b', 'c'])
  assert.deepEqual(notesFound(notes, 'algo').map(n => n.id), ['a', 'c'])
  assert.deepEqual(notesFound(notes, 'ALGORITHMS heap').map(n => n.id), ['c'])
  assert.deepEqual(notesFound(notes, 'nothing'), [])
})

test('the link from Notes names a note and maybe a heading; anything else names none', () => {
  assert.deepEqual(notesLink('/new?notes=n-123'), { id: 'n-123', heading: null })
  assert.deepEqual(notesLink('/new?notes=abc&heading=Stored%20XSS'), { id: 'abc', heading: 'Stored XSS' })
  assert.deepEqual(notesLink('/new/?notes=abc&heading=%20%20'), { id: 'abc', heading: null })
  assert.equal(notesLink('/new'), null)
  assert.equal(notesLink('/new?subject=3'), null)
  assert.equal(notesLink('/sky?notes=abc'), null)
  assert.equal(notesLink('/new?notes=a%20b'), null, 'an id that cannot be a note\'s')
  assert.equal(notesLink(`/new?notes=${'x'.repeat(201)}`), null)
})

test("the heading a link names is found in the note whatever its case or spacing, as the note writes it", () => {
  const blocks = [
    { type: 'heading', level: 1, text: 'How it works' },
    { type: 'para', text: 'How it works' },
    { type: 'heading', level: 3, text: 'Cost  of a heap' },
  ]
  assert.equal(headingIn(blocks, 'how IT works'), 'How it works')
  assert.equal(headingIn(blocks, ' Cost of a heap '), 'Cost  of a heap')
  assert.equal(headingIn(blocks, 'Not there'), null)
  assert.equal(headingIn(blocks, null), null)
})

/** A stand-in for sessionStorage. */
function storage() {
  const items = new Map()
  return { items, getItem: k => items.get(k) ?? null, setItem: (k, v) => items.set(k, String(v)), removeItem: k => items.delete(k) }
}

test('a link to a note is kept while signing in, followed once, and not after it has waited too long', () => {
  const s = storage()
  keepLink(s, '/new?notes=abc&heading=Cost', 1000)
  assert.equal(takeLink(s, 2000), '/new?notes=abc&heading=Cost')
  assert.equal(takeLink(s, 2000), null, 'once')
  keepLink(s, '/new?notes=abc', 1000)
  assert.equal(takeLink(s, 1000 + KEPT_FOR_MS + 1), null)
  // Only a link to a note is kept, and nothing odd is followed.
  keepLink(s, '/sky', 1000)
  keepLink(s, '/', 1000)
  assert.equal(s.items.size, 0)
  s.setItem(KEPT_LINK, JSON.stringify({ path: 'https://evil.test/new?notes=a', at: 1000 }))
  assert.equal(takeLink(s, 1000), null)
  s.setItem(KEPT_LINK, '{not json')
  assert.equal(takeLink(s, 1000), null)
  // Storage that refuses everything (private browsing) is not an error.
  const off = { getItem() { throw new Error('off') }, setItem() { throw new Error('off') }, removeItem() { throw new Error('off') } }
  keepLink(off, '/new?notes=abc', 1)
  assert.equal(takeLink(off, 1), null)
})

test("a written note's lines come back as they were written, and read back as the same note", () => {
  const text = '# Stored XSS\nThe script is saved on the server.\n## Defences\nEscape output.\n### Deep\nA point'
  const blocks = writtenBlocks(text)
  assert.equal(writtenText(blocks), text)
  assert.deepEqual(writtenBlocks(writtenText(blocks)), blocks)
  // A note's paragraph is a line; a heading deeper than three is written as three; pictures are not lines.
  assert.equal(writtenText([{ type: 'heading', level: 5, text: 'H' }, { type: 'para', text: 'P' }, { type: 'image', src: 'data:image/png;base64,AA==' }]), '### H\nP')
})

test('Edit is offered only on a note the writer keeps as it is: no key facts, nesting, paragraphs or pictures', () => {
  assert.ok(canEditWritten(writtenBlocks('# Stored XSS\nThe script is saved.\n## Defences\nEscape output.')))
  assert.ok(canEditWritten([]))
  const fine = [{ type: 'heading', level: 1, text: 'H' }, { type: 'bullet', depth: 0, text: 'A point' }]
  assert.ok(canEditWritten(fine))
  for (const odd of [
    { type: 'bullet', depth: 0, text: 'A point', keyFact: true },
    { type: 'bullet', depth: 1, text: 'Nested' },
    { type: 'para', text: 'One sentence. Then another.' },
    { type: 'heading', level: 4, text: 'Deep' },
    { type: 'heading', level: 2, text: 'Marked', keyFact: true },
    { type: 'image', src: '/api/files/1-000000000000000000000000.png' },
    { type: 'bullet', depth: 0, text: '# Looks like a heading' },
    { type: 'bullet', depth: 0, text: '- Starts with a mark' },
  ]) assert.equal(canEditWritten([...fine, odd]), false, JSON.stringify(odd))
})

test("a failed send says the cards weren't sent and why; out of reach, that some may have gone; part-way, that those that went are unticked", () => {
  const noDeck = 'This subject has no GetFlashed deck yet. Open GetFlashed once so Tidal can make one, then send again.'
  assert.equal(cardsFailedText(1, noDeck), `The card wasn't sent. ${noDeck}`)
  // GetFlashed, Tidal or Blank itself out of reach: a call that timed out may have got there.
  for (const said of ['GetFlashed could not be reached. Try again in a minute.', "Tidal can't be reached right now. Try again in a minute.", UNREACHABLE]) {
    assert.equal(cardsFailedText(3, said), `The cards may not have been sent. ${said} ${MAY_HAVE_GONE}`)
  }
  const some = '50 of the 70 cards reached GetFlashed before it stopped. Sign in first.'
  assert.equal(cardsFailedText(70, some, 50), `${some} Those 50 are unticked, so sending again sends only the rest.`)
})

test('after a send that stopped part-way, the first cards sent are unticked and the rest stay as they were', () => {
  const cards = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, on: true, front: id, back: id }))
  const edits = { b: { on: false } }
  const after = withEdits(cards, afterPartSend(edits, ['a', 'c', 'd', 'e'], 2))
  assert.deepEqual(after.map(c => [c.id, c.on]), [['a', false], ['b', false], ['c', false], ['d', true], ['e', true]])
  assert.deepEqual(afterPartSend(edits, ['a', 'c'], 0), edits)
})
