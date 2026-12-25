// Missed points as cards: the question the account's own AI is asked, reading what it answers, and the cards cut from the
// lines themselves when there is no AI to ask (server/cards.mjs); then the same on the real server with the fake Tidal.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { cardLines, cardsPrompt, cardsFrom, cutCards } from '../server/cards.mjs'
import { startFakeTidal } from './testing/fake-tidal.mjs'
import { startBlank, signInAs, sampleSignIn, api } from './testing/rig.mjs'
import './testing/warnings.mjs'

process.env.TZ = 'Europe/London'

// ---------- the lines ----------

const text = (id, heading, words) => ({ id, kind: 'text', heading, text: words })
/** A topic from a note: a paragraph that leads in to two bullets, one with a bullet of its own, a picture and a paragraph. */
const BLOCKS = [
  { type: 'heading', level: 1, text: 'Efficiency' },
  { type: 'para', text: 'An algorithm is judged by:' },
  { type: 'bullet', depth: 0, text: 'Time - how fast it runs' },
  { type: 'bullet', depth: 1, text: 'counted in steps' },
  { type: 'bullet', depth: 0, text: 'Space - how much memory it takes' },
  { type: 'image', src: '/api/files/1-abc.png', caption: 'A graph of both' },
  { type: 'para', text: 'Time matters most. It is counted for a growing input.' },
]
const POINTS = [
  text('b1', 'Efficiency', 'An algorithm is judged by:'),
  text('b2', 'Efficiency', 'Time - how fast it runs'),
  text('b3', 'Efficiency', 'counted in steps'),
  text('b4', 'Efficiency', 'Space - how much memory it takes'),
  { id: 'b5', kind: 'whole', heading: 'Efficiency', text: 'A graph of both', image: '/api/files/1-abc.png' },
  text('b6s0', 'Efficiency', 'Time matters most.'),
  text('b6s1', 'Efficiency', 'It is counted for a growing input.'),
]
/** Lines as they stand in no note (slides, key facts): the words under a heading, none of them a bullet. */
const flat = (heading, ...lines) => cardLines(lines.map((words, i) => text(`${heading}${i}`, heading, words)), null)
const all = lines => new Set(lines.filter(l => !l.picture).map(l => l.id))

test("a topic's lines: how deep each is in its note, a picture told apart; slides and key facts have no depth", () => {
  assert.deepEqual(cardLines(POINTS, BLOCKS).map(l => [l.id, l.depth, l.picture]), [
    ['b1', 0, false], ['b2', 1, false], ['b3', 2, false], ['b4', 1, false], ['b5', 0, true], ['b6s0', 0, false], ['b6s1', 0, false],
  ])
  assert.deepEqual(cardLines(POINTS, null).map(l => l.depth), [0, 0, 0, 0, 0, 0, 0])
  // A note changed under its topic (never by Blank, which keeps the old one) is no reason to fail.
  assert.deepEqual(cardLines([text('b40', 'H', 'gone'), text('x', 'H', 'odd')], BLOCKS).map(l => l.depth), [0, 0])
})

// ---------- what the AI is asked ----------

test('the AI is asked with the topic, its subject and every line in order, the missed ones starred', () => {
  const asked = cardsPrompt({ subject: 'CSC2032 Algorithms', topic: 'Judging an algorithm', lines: cardLines(POINTS, BLOCKS), missed: new Set(['b1', 'b4']) })
  assert.match(asked, /"Judging an algorithm"/)
  assert.match(asked, /CSC2032 Algorithms/)
  const notes = asked.split('"""')[1].trim().split('\n')
  assert.deepEqual(notes, [
    '## Efficiency',
    '1* An algorithm is judged by:',
    '2 - Time - how fast it runs',
    '3   - counted in steps',
    '4* - Space - how much memory it takes',
    '(picture: A graph of both)',
    '6 Time matters most.',
    '7 It is counted for a growing input.',
  ])
  assert.match(asked, /JSON/)
})

test('a heading comes again only when it changes, and a picture with no caption says no more than that', () => {
  const points = [text('a', 'One', 'first'), { id: 'p', kind: 'whole', heading: 'One', text: 'Picture' }, text('b', 'Two', 'second'), text('c', 'Two', 'third')]
  const asked = cardsPrompt({ subject: 'S', topic: 'T', lines: cardLines(points, null), missed: new Set(['b']) })
  assert.deepEqual(asked.split('"""')[1].trim().split('\n'), ['## One', '1 first', '(picture)', '## Two', '3* second', '4 third'])
})

test('a very long topic is asked about within bounds: every missed line goes, the others until there is no more room', () => {
  const lines = cardLines(Array.from({ length: 400 }, (_, i) => text(`l${i}`, 'H', `${i} ${'word '.repeat(100)}`)), null)
  const asked = cardsPrompt({ subject: 'S', topic: 'T', lines, missed: new Set(['l399', 'l0']) })
  assert.ok(asked.length < 50_000, `${asked.length} characters`)
  assert.match(asked, /^1\* 0 word/m)
  assert.match(asked, /^400\* 399 word/m)
  assert.match(asked, /^2 1 word/m)
  assert.doesNotMatch(asked, /^399 398 word/m)
  // A line may be 4,000 characters in Blank: the AI is sent the first 2,000 of it.
  const long = cardsPrompt({ subject: 'S', topic: 'T', lines: cardLines([text('l', 'H', 'x'.repeat(4000))], null), missed: new Set(['l']) })
  assert.match(long, /x{2000}/)
  assert.doesNotMatch(long, /x{2001}/)
})

// ---------- what the AI answers ----------

const LINES = cardLines(POINTS, BLOCKS)
const answer = (...cards) => JSON.stringify({ cards })

test('its answer as cards: the question, the answer and the missed points each covers', () => {
  const missed = new Set(['b1', 'b2', 'b4'])
  const said = answer(
    { lines: [1, 2, 4], q: ' What two things is an algorithm judged by? ', a: '- Time\n- Space' },
    { lines: [2, 3], q: 'What does time measure in an algorithm?', a: 'How fast it runs' },
  )
  const cards = [
    { front: 'What two things is an algorithm judged by?', back: '- Time\n- Space', points: ['b1', 'b2', 'b4'] },
    { front: 'What does time measure in an algorithm?', back: 'How fast it runs', points: ['b2'] },
  ]
  assert.deepEqual(cardsFrom(said, LINES, missed), cards)
  assert.deepEqual(cardsFrom(`Here they are:\n\`\`\`json\n${said}\n\`\`\``, LINES, missed), cards, 'in a fence, with words around it')
  assert.deepEqual(cardsFrom(`${said}\nThat covers them all.`, LINES, missed), cards)
})

test('a card on no missed line, with a side empty or odd, or asked twice is left out; long sides are cut to what GetFlashed takes', () => {
  const missed = new Set(['b2'])
  assert.deepEqual(cardsFrom(answer(
    { lines: [4], q: 'About a line they knew?', a: 'Yes' },
    { lines: [99], q: 'About no line?', a: 'Yes' },
    { q: 'With no lines?', a: 'Yes' },
    { lines: [2], q: '  ', a: 'Yes' },
    { lines: [2], q: 'No answer?', a: '' },
    { lines: [2], q: 7, a: ['x'] },
    null,
    'words',
    { lines: ['2'], q: 'A number in quotes?', a: 'Is still a number' },
    { lines: [2], q: 'a number in  QUOTES?', a: 'Again' },
  ), LINES, missed), [{ front: 'A number in quotes?', back: 'Is still a number', points: ['b2'] }])
  const [long] = cardsFrom(answer({ lines: [2], q: 'q'.repeat(3000), a: 'a'.repeat(9000) }), LINES, missed)
  assert.equal(long.front.length, 1000)
  assert.equal(long.back.length, 4000)
})

test('an answer that is no cards at all gives none', () => {
  for (const said of ['', 'Sorry, I can’t do that.', '{"cards":', '{"cards":{}}', '[]', '{}', 'null', '{"cards":[]}']) {
    assert.deepEqual(cardsFrom(said, LINES, new Set(['b2'])), [], said)
  }
})

// ---------- cards cut from the lines ----------

const cut = (lines, missed = all(lines)) => cutCards(lines, missed).map(c => [c.front, c.back])

test('cut: a line that leads in to others asks for them all, under its heading, whichever of them was missed', () => {
  assert.deepEqual(cutCards(LINES, new Set(['b4'])), [
    { front: 'Efficiency\nAn algorithm is judged by…', back: 'Time - how fast it runs\ncounted in steps\nSpace - how much memory it takes', points: ['b4'] },
  ])
  assert.deepEqual(cutCards(LINES, new Set(['b1', 'b3', 'b4']))[0].points, ['b1', 'b3', 'b4'])
  // With no depth to go by, up to the next line that leads in.
  assert.deepEqual(cut(flat('Cases', 'Best case:', 'Fewest steps', 'Worst case:', 'Most steps', 'What we plan for')), [
    ['Cases\nBest case…', 'Fewest steps'],
    ['Cases\nWorst case…', 'Most steps\nWhat we plan for'],
  ])
})

test('cut: a word and its meaning, then a sentence at its verb, then a long line a third of the way in', () => {
  assert.deepEqual(cut(flat('Notation', 'Big Omega - the lower bound')), [['Notation\nBig Omega…', 'the lower bound']])
  assert.deepEqual(cut(flat('Notation', 'Big Theta: a tight bound')), [['Notation\nBig Theta…', 'a tight bound']])
  assert.deepEqual(cut(flat('Relaxation', 'Each edge is relaxed V - 1 times in total.')), [['Relaxation\nEach edge is…', 'relaxed V - 1 times in total.']])
  assert.deepEqual(cut(flat('War', 'Britain, France and Poland against Germany from the first of September')), [['War\nBritain, France and Poland…', 'against Germany from the first of September']])
  // A dash far into a sentence is no word and its meaning.
  assert.deepEqual(cut(flat('Sorting', 'Quicksort is the one most libraries use for large arrays - fast on average')), [['Sorting\nQuicksort is…', 'the one most libraries use for large arrays - fast on average']])
})

test('cut: short lines under one heading, with nowhere to cut, are asked for together', () => {
  assert.deepEqual(cut(flat('Divide and conquer sorts', 'Quicksort', 'Merge sort')), [['Divide and conquer sorts', 'Quicksort\nMerge sort']])
  const lines = [...flat('One', 'Alpha'), ...flat('Two', 'Beta')]
  assert.deepEqual(cut(lines), [['One', 'Alpha'], ['Two', 'Beta']])
  // Only the missed ones: a line on its own is no list whose other parts belong with it.
  assert.deepEqual(cut(flat('Sorts', 'Quicksort', 'Merge sort'), new Set(['Sorts1'])), [['Sorts', 'Merge sort']])
})

test('cut: the same card twice is one, a line that leads in to nothing is still a card, and nothing remembered is asked', () => {
  assert.deepEqual(cutCards(flat('Notation', 'Big O - an upper bound', 'Big O -  an Upper bound'), new Set(['Notation0', 'Notation1'])), [
    { front: 'Notation\nBig O…', back: 'an upper bound', points: ['Notation0', 'Notation1'] },
  ])
  assert.deepEqual(cut(flat('Efficiency', 'Judging an algorithm:')), [['Efficiency', 'Judging an algorithm']])
  assert.deepEqual(cutCards(LINES, new Set()), [])
})

// ---------- on the real server ----------

const OWN = 'Each is one of your own lines to finish.'
const NO_KEY = `${OWN} Add an AI key in Tidal and Blank writes proper questions instead.`
const SAMPLE = `${OWN} With a Tidal account and an AI key, Blank writes proper questions instead.`
const failed = why => `The AI couldn't write these, so each is one of your own lines to finish. ${why}`

let tidal
let blank
let tidalId
let cookie
let subjectId
let topicId

const call = (method, route, body, as = cookie) => api(blank, as, method, route, body)
const drafts = (points, as, topic = topicId) => call('POST', '/cards/drafts', { topicId: topic, points }, as)
const asked = () => tidal.seen.filter(r => r.path === '/internal/ai')
/** A topic of `n` lines under one heading, in the account's subject. */
const makeTopic = async (name, points, sourceId) => (await call('POST', '/topics', { subjectId, sourceId, name, selection: {}, points })).json.id
/** The numbers of the lines starred in what the AI was asked. */
const starred = record => [...record.body.content[0].text.matchAll(/^(\d+)\* /gm)].map(m => Number(m[1]))

before(async () => {
  tidal = await startFakeTidal()
  blank = await startBlank({ BLANK_PREVIEW: '1' }, { tidal })
  tidalId = tidal.addAccount().id
  tidal.addSubject(tidalId, { name: 'CSC2032 Algorithms' })
  cookie = await signInAs(blank, tidal, tidalId)
  subjectId = (await call('GET', '/home')).json.subjects[0].id
  const blocks = BLOCKS.filter(b => b.type !== 'image')
  const source = (await call('POST', '/sources', { subjectId, kind: 'note', title: 'Efficiency', content: { blocks } })).json
  const points = [
    text('b1', 'Efficiency', 'An algorithm is judged by:'), text('b2', 'Efficiency', 'Time - how fast it runs'), text('b3', 'Efficiency', 'counted in steps'),
    text('b4', 'Efficiency', 'Space - how much memory it takes'), text('b5s0', 'Efficiency', 'Time matters most.'), text('b5s1', 'Efficiency', 'It is counted for a growing input.'),
  ]
  topicId = await makeTopic('Judging an algorithm', points, source.id)
})
after(async () => {
  await blank?.stop()
  await tidal?.close()
})

test("with an AI key in Tidal the account's own AI writes the cards: asked once, through Tidal, with the topic's lines", async t => {
  t.after(() => { tidal.ai = { key: false, answer: '', state: null } })
  tidal.ai = { key: true, answer: answer({ lines: [1, 2, 4], q: 'What two things is an algorithm judged by?', a: '- Time\n- Space' }), state: null }
  const before = asked().length
  const r = await drafts(['b1', 'b4'])
  assert.deepEqual([r.status, r.json], [200, {
    cards: [{ front: 'What two things is an algorithm judged by?', back: '- Time\n- Space', points: ['b1', 'b4'] }], by: 'ai', said: '', again: false,
  }])
  assert.equal(asked().length, before + 1)
  const { body, headers, accountId } = asked().at(-1)
  assert.equal(accountId, tidalId)
  assert.equal(headers['x-tidal-grant'], tidal.grantsOf(tidalId)[0])
  assert.deepEqual(Object.keys(body).sort(), ['content', 'maxTokens', 'tier'])
  assert.equal(body.tier, 'fast')
  assert.equal(body.content.length, 1)
  assert.match(body.content[0].text, /"Judging an algorithm"/)
  assert.match(body.content[0].text, /CSC2032 Algorithms/)
  assert.match(body.content[0].text, /^1\* An algorithm is judged by:\n2 - Time - how fast it runs\n3   - counted in steps\n4\* - Space/m)
  // Nothing is kept or sent on: the cards go to GetFlashed only when the person sends them.
  assert.equal((await blank.db()).prepare('select count(*) as n from cards').get().n, 0)
  assert.equal(tidal.calls('/internal/cards'), 0)
})

test('with no key the cards are cut from the lines, and say how to get questions; so are the sample’s, which never asks Tidal', async () => {
  const mine = await drafts(['b4'])
  assert.deepEqual([mine.status, mine.json], [200, {
    cards: [{ front: 'Efficiency\nAn algorithm is judged by…', back: 'Time - how fast it runs\ncounted in steps\nSpace - how much memory it takes', points: ['b4'] }],
    by: 'lines', said: NO_KEY, again: false,
  }])
  const sample = await sampleSignIn(blank)
  const star = (await call('GET', '/sky', undefined, sample)).json.stars[0]
  const { topic } = (await call('GET', `/topics/${star.id}`, undefined, sample)).json
  const before = asked().length
  const r = await drafts(topic.points.filter(p => p.kind === 'text').slice(0, 3).map(p => p.id), sample, star.id)
  assert.equal(r.status, 200)
  assert.deepEqual([r.json.by, r.json.said, r.json.again], ['lines', SAMPLE, false])
  assert.ok(r.json.cards.length >= 1)
  assert.equal(asked().length, before)
})

test("an AI that can't, won't or takes too long: cards cut from the lines, why, and that it can be asked again", async t => {
  t.after(() => { tidal.ai = { key: false, answer: '', state: null }; tidal.fail = null })
  const said = async (state, answered = '') => {
    tidal.ai = { key: true, answer: answered, state }
    const r = await drafts(['b4'])
    assert.equal(r.status, 200, state)
    assert.equal(r.json.by, 'lines', state)
    assert.equal(r.json.cards.length, 1, state)
    return [r.json.said, r.json.again]
  }
  assert.deepEqual(await said('refused'), [failed("It wouldn't answer."), true])
  assert.deepEqual(await said('too_long'), [failed('Its answer was too long.'), true])
  assert.deepEqual(await said('busy'), [failed("You've used your AI requests for this hour. Try again later."), true])
  assert.deepEqual(await said('key_refused'), [failed('Anthropic refused your AI key. Check it in Tidal.'), true])
  assert.deepEqual(await said('provider_busy'), [failed('Anthropic is busy. Try again in a minute.'), true])
  assert.deepEqual(await said('timeout'), [failed('It took too long.'), true])
  assert.deepEqual(await said('odd'), [failed("Its answer couldn't be read."), true])
  assert.deepEqual(await said(null, 'Sorry, no.'), [failed("Its answer couldn't be read."), true])
  // A Tidal with no AI set up, or from before it had any: nothing the person can do, so nothing is said of it.
  assert.deepEqual(await said('not_set_up'), [OWN, false])
  assert.deepEqual(await said('no_route'), [OWN, false])
  tidal.fail = 'network'
  assert.deepEqual(await said(null), [failed("Tidal can't be reached right now. Try again in a minute."), true])
})

test('many missed points are asked about 40 at a time, each call starring only its own', async t => {
  t.after(() => { tidal.ai = { key: false, answer: '', state: null } })
  const points = Array.from({ length: 100 }, (_, i) => text(`k${i}`, 'Facts', `Fact number ${i}`))
  const topic = await makeTopic('A hundred facts', points)
  // Answers with a card for each line starred.
  tidal.ai = {
    key: true, state: null,
    answer: body => answer(...[...body.content[0].text.matchAll(/^(\d+)\* (.*)$/gm)].map(m => ({ lines: [Number(m[1])], q: `Which fact is ${m[2]}?`, a: m[1] }))),
  }
  const before = asked().length
  const missed = points.filter((_, i) => i % 10).map(p => p.id) // 90 of them
  const r = await drafts(missed, cookie, topic)
  assert.deepEqual(asked().slice(before).map(x => starred(x).length).sort((a, b) => a - b), [10, 40, 40])
  assert.equal(r.json.by, 'ai')
  assert.deepEqual(r.json.cards.map(c => c.points[0]), missed, 'in the order of the topic')
  // One of the calls failing is no half answer: they are all cut from the lines.
  let n = 0
  const good = tidal.ai.answer
  tidal.ai.answer = body => (++n === 2 ? 'Sorry, no.' : good(body))
  const partly = (await drafts(missed, cookie, topic)).json
  assert.deepEqual([partly.by, partly.again], ['lines', true])
})

test("only text points of the account's own topic, 1 to 200 of them, each once", async t => {
  t.after(() => { tidal.ai = { key: false, answer: '', state: null } })
  const refused = async (points, topic) => { const r = await drafts(points, cookie, topic); return [r.status, r.json.error] }
  const none = 'There are no points to make cards from.'
  assert.deepEqual(await refused([]), [400, none])
  assert.deepEqual(await refused('b1'), [400, none])
  assert.deepEqual(await refused(['nope', 7, null]), [400, none], 'tidied away since')
  assert.deepEqual(await refused(Array.from({ length: 201 }, (_, i) => `k${i}`)), [400, 'Up to 200 points can be made into cards at once.'])
  assert.equal((await refused(['b1'], 99999))[0], 404)
  const other = tidal.addAccount().id
  tidal.addSubject(other, { name: 'CSC2031 Security' })
  assert.equal((await drafts(['b1'], await signInAs(blank, tidal, other))).status, 404, "another account's topic")
  assert.equal((await drafts(['b1'], null)).status, 401)
  const picture = await makeTopic('A picture', [{ id: 'p', kind: 'whole', heading: 'H', text: 'Picture' }, text('q', 'H', 'Alpha')])
  assert.deepEqual(await refused(['p'], picture), [400, none])
  const r = await drafts(['q', 'p', 'q', 'gone'], cookie, picture)
  assert.deepEqual(r.json.cards, [{ front: 'H', back: 'Alpha', points: ['q'] }])
})

test('a grant Tidal has ended signs the account out as its cards are asked for', async () => {
  const other = tidal.addAccount().id
  tidal.addSubject(other, { name: 'CSC2031 Security' })
  const session = await signInAs(blank, tidal, other)
  const subject = (await call('GET', '/home', undefined, session)).json.subjects[0].id
  const topic = (await call('POST', '/topics', { subjectId: subject, name: 'T', selection: {}, points: [text('a', 'H', 'Alpha')] }, session)).json.id
  tidal.endGrants(other, 'revoked')
  assert.equal((await drafts(['a'], session, topic)).status, 401)
  assert.equal((await call('GET', '/me', undefined, session)).json.account, null)
})
