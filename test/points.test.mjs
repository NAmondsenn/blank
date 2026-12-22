// How a source becomes points and hints (src/lib/points.ts): the headings a hint round shows, never one that only
// repeats the topic's name, and a note the user writes in Blank, one point per line. They run here
// with Node's type stripping, like test/sky.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { headingRanges, hintsFor, notePoints, sectionNames, sentences, writtenBlocks, writtenProblem } from '../src/lib/points.ts'

const pointsUnder = (...headings) => headings.map((heading, i) => ({ id: `p${i}`, kind: 'text', heading, text: `Point ${i}` }))

test("a heading that is the topic's name, give or take case, punctuation and a short form in brackets, is no hint", () => {
  const points = pointsUnder('Cross-site scripting (XSS)', 'Stored XSS', 'Reflected XSS', 'Stored XSS')
  assert.deepEqual(hintsFor(points, 'Cross-site scripting'), ['Stored XSS', 'Reflected XSS'])
  assert.deepEqual(hintsFor(pointsUnder('Cross-site scripting', 'Defences'), 'Cross-site scripting (XSS)'), ['Defences'])
  assert.deepEqual(hintsFor(pointsUnder('sql injection!', 'Prepared statements'), 'SQL injection'), ['Prepared statements'])
  assert.deepEqual(hintsFor(pointsUnder('CROSS SITE SCRIPTING'), 'Cross-site scripting'), [])
})

test("a heading inside the topic's name, or holding it, is no hint either", () => {
  const points = pointsUnder('Sockets', 'Sockets in Java: an overview', 'Server sockets', 'Closing a socket')
  assert.deepEqual(hintsFor(points, 'Sockets in Java'), ['Server sockets', 'Closing a socket'])
})

test('only whole words count: a heading that merely shares letters with the name stays', () => {
  assert.deepEqual(hintsFor(pointsUnder('Java', 'Scripts'), 'JavaScript basics'), ['Java', 'Scripts'])
  assert.deepEqual(hintsFor(pointsUnder('Locks', 'Deadlock'), 'Threads and locks'), ['Deadlock'])
})

test('the hints keep the order they first appear in, each once', () => {
  const points = pointsUnder('Bellman-Ford', 'Dijkstra', 'Bellman-Ford', 'Negative cycles')
  assert.deepEqual(hintsFor(points, 'Shortest paths'), ['Bellman-Ford', 'Dijkstra', 'Negative cycles'])
})

test('with every heading the name, there are no hints at all', () => {
  assert.deepEqual(hintsFor(pointsUnder('Design patterns', 'Design patterns'), 'Design patterns'), [])
  assert.deepEqual(hintsFor([], 'Design patterns'), [])
})

test('a paragraph is split into its sentences, never at a full stop that shortens a word', () => {
  assert.deepEqual(sentences('Dr. Dijkstra published it in 1959. See Fig. 3 for the proof.'), ['Dr. Dijkstra published it in 1959.', 'See Fig. 3 for the proof.'])
  assert.deepEqual(sentences('Greedy algorithms, e.g. Prim, are fast. Others (cf. Eq. 4) are not.'), ['Greedy algorithms, e.g. Prim, are fast.', 'Others (cf. Eq. 4) are not.'])
  assert.deepEqual(sentences('Edsger W. Dijkstra and E. F. Codd et al. Both won it.'), ['Edsger W. Dijkstra and E. F. Codd et al. Both won it.'])
  assert.deepEqual(sentences('See No. 7 in the list. Is it sorted? No. It never was.'), ['See No. 7 in the list.', 'Is it sorted?', 'No.', 'It never was.'])
  assert.deepEqual(sentences('Apples, pears, etc. The rest is fruit too!  "Yes," she said.'), ['Apples, pears, etc.', 'The rest is fruit too!', '"Yes," she said.'])
})

test('two sections with the same heading are two: each is picked by itself', () => {
  const blocks = writtenBlocks('# Stacks\n## Example\nPush and pop.\n# Queues\n## Example\nFirst in, first out.')
  const keys = headingRanges(blocks).map(r => r.key)
  assert.equal(new Set(keys).size, 4)
  assert.deepEqual(sectionNames(keys), ['Stacks', 'Example', 'Queues', 'Example'])
  assert.deepEqual(notePoints('T', blocks, [keys[1]]).map(p => p.text), ['Push and pop.'])
  assert.deepEqual(notePoints('T', blocks, [keys[3]]).map(p => p.text), ['First in, first out.'])
  assert.equal(keys[1], 'Example', 'the first is known by its words, as a link from Notes names it')
})

// ---------- a note written in Blank ----------

const WRITTEN = `# Stored XSS
The script is saved on the server.
- It runs for every visitor. Even the admin.

## Defences
   Escape output.   
#
* Use a content security policy.
`

test('a written note is one point per line; a line starting with # is a heading, ## one level down', () => {
  assert.deepEqual(writtenBlocks(WRITTEN), [
    { type: 'heading', level: 1, text: 'Stored XSS' },
    { type: 'bullet', depth: 0, text: 'The script is saved on the server.' },
    { type: 'bullet', depth: 0, text: 'It runs for every visitor. Even the admin.' },
    { type: 'heading', level: 2, text: 'Defences' },
    { type: 'bullet', depth: 0, text: 'Escape output.' },
    { type: 'bullet', depth: 0, text: 'Use a content security policy.' },
  ])
  assert.deepEqual(writtenBlocks('\n  \n#   \n'), [])
  assert.deepEqual(writtenBlocks('### Deep\r\nA point'), [{ type: 'heading', level: 3, text: 'Deep' }, { type: 'bullet', depth: 0, text: 'A point' }])
})

test("a written note's points are its lines, each one whole, and its headings are not points", () => {
  const points = notePoints('Cross-site scripting', writtenBlocks(WRITTEN), null)
  assert.deepEqual(points.map(p => p.text), [
    'The script is saved on the server.', 'It runs for every visitor. Even the admin.', 'Escape output.', 'Use a content security policy.',
  ])
  assert.deepEqual(points.map(p => p.heading), ['Stored XSS', 'Stored XSS', 'Defences', 'Defences'])
  assert.deepEqual(notePoints('Cross-site scripting', writtenBlocks(WRITTEN), ['Defences']).map(p => p.text),
    ['Escape output.', 'Use a content security policy.'])
})

test("a written note's hints are its headings; lines before any heading are under the note's title, which is no hint when it names the topic", () => {
  const blocks = writtenBlocks(`Input reaches the page unescaped.\n${WRITTEN}`)
  assert.deepEqual(hintsFor(notePoints('Cross-site scripting', blocks, null), 'Cross-site scripting'), ['Stored XSS', 'Defences'])
  assert.deepEqual(hintsFor(notePoints('Week 3', blocks, null), 'Cross-site scripting'), ['Week 3', 'Stored XSS', 'Defences'])
})

test('a written note needs a title and a point, and keeps to the caps, each said in a sentence', () => {
  const blocks = writtenBlocks(WRITTEN)
  assert.equal(writtenProblem('Cross-site scripting', blocks), null)
  assert.equal(writtenProblem('  ', blocks), 'Give the note a title.')
  assert.equal(writtenProblem('Headings only', writtenBlocks('# One\n# Two')), "Write at least one point: a line that doesn't start with #.")
  assert.equal(writtenProblem('Long', writtenBlocks('x'.repeat(4001))), 'A line in a note can be up to 4,000 characters.')
  assert.equal(writtenProblem('Many', writtenBlocks('A point\n'.repeat(2001))), 'A note can hold up to 2,000 lines.')
  assert.equal(writtenProblem('x'.repeat(121), blocks), 'A title can be up to 120 characters.')
})
