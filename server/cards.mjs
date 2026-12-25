// Missed points as cards for GetFlashed. With an AI key in Tidal, the account's own AI writes them, a question and its
// answer each: cardsPrompt is what it is asked, and cardsFrom reads what it says. With no key, or when it can't, cutCards
// cuts them from the lines themselves: the start of a line, to finish. Pure: server.mjs has the route and asks Tidal.

/** What GetFlashed takes of a card's front and of its back, in characters. */
export const FRONT_MAX = 1000
export const BACK_MAX = 4000

// What the AI is sent of a line, and of all the lines that weren't missed: plenty for a real topic.
const LINE_SENT = 2000
const OTHERS_SENT = 30_000

const oneLine = text => text.replace(/\s+/g, ' ').trim()

/**
 * A topic's points as lines, in order: { id, heading, text, picture, depth }. `blocks` are the note's it was made from, or
 * null: a paragraph is at depth 0, a bullet at 1, a bullet inside it at 2. A slide's lines and key facts are all at 0.
 */
export function cardLines(points, blocks) {
  return points.map(({ id, kind, heading, text }) => {
    const block = blocks?.[/^b(\d+)/.exec(id)?.[1]]
    return { id, heading, text: oneLine(text), picture: kind !== 'text', depth: block?.type === 'bullet' ? block.depth + 1 : 0 }
  })
}

// ---------- written by the AI ----------

/**
 * What the AI is asked: the topic's lines, numbered, the missed ones (`missed`, a Set of ids) starred, and how to write a
 * card worth having. Every missed line is in it, and the others, there for it to understand them by, until OTHERS_SENT.
 */
export function cardsPrompt({ subject, topic, lines, missed }) {
  const notes = []
  let heading = null
  let room = OTHERS_SENT
  for (const [i, line] of lines.entries()) {
    const star = missed.has(line.id)
    const words = line.text.slice(0, LINE_SENT)
    const said = line.picture
      ? `(picture${line.text === 'Picture' ? '' : `: ${words}`})`
      : `${i + 1}${star ? '*' : ''} ${line.depth ? `${'  '.repeat(line.depth - 1)}- ` : ''}${words}`
    if (!star && (room -= said.length) < 0) continue
    if (line.heading !== heading) {
      heading = line.heading
      notes.push(`## ${heading}`)
    }
    notes.push(said)
  }
  return `You write flashcards for a student revising "${topic}" in their subject ${subject}. They wrote down everything they could remember of the topic, then checked it against their notes. Here are the notes, one numbered line each. A line marked * is one they missed.

Notes:
"""
${notes.join('\n')}
"""

Write the cards that will teach them the lines marked *.

- A card asks for one thing. Put lines that only make sense together (a line ending in a colon and the lines under it) in one card, and lines that say the same thing in one card. Never write two cards with the same answer.
- Cover every * line that holds something to learn, and leave out one that doesn't, such as a line that only sets up an example. A line without * is there to help you understand the others: it gets no card.
- "q" is a real question with one clear answer, at most 20 words. It will sit in a deck with the whole subject's cards, so it must make sense by itself: name what it is about, never "this", "it" or "the topic".
- Ask for the part worth knowing: the name, the number, the reason, the difference. Someone who hasn't learnt the notes must not be able to work the answer out from the question, so keep the answer's words out of it.
- "a" is only the answer, as short as it can be: a few words or one sentence, in the notes' own words. When it is several things, one to a line, each starting with "- ".
- Use only what the notes say. Don't add facts, examples or corrections.
- Plain text, in the language of the notes: no bold, no headings.

Answer with JSON only, nothing before or after it: {"cards":[{"lines":[2,3],"q":"...","a":"..."}]}. "lines" are the numbers of the * lines the card covers.`
}

/**
 * The cards in what the AI said: [{ front, back, points }], `points` the ids of the missed lines a card covers. One with a
 * side empty, on no missed line, or asking what one before it asks is left out, and an answer that can't be read is no
 * cards. It is taken as anything from outside is: only words, and no more of them than GetFlashed takes.
 */
export function cardsFrom(said, lines, missed) {
  let cards = null
  try { cards = JSON.parse(said.slice(said.indexOf('{'), said.lastIndexOf('}') + 1)).cards } catch { /* not JSON */ }
  if (!Array.isArray(cards)) return []
  const side = (words, max) => (typeof words === 'string' ? words.trim().slice(0, max) : '')
  const asked = new Set()
  return cards.flatMap(card => {
    const front = side(card?.q, FRONT_MAX)
    const back = side(card?.a, BACK_MAX)
    const covers = new Set(Array.isArray(card?.lines) ? card.lines.map(Number) : [])
    const points = lines.filter((line, i) => covers.has(i + 1) && missed.has(line.id)).map(line => line.id)
    const question = oneLine(front).toLowerCase()
    if (!front || !back || !points.length || asked.has(question)) return []
    asked.add(question)
    return [{ front, back, points }]
  })
}

// ---------- cut from the lines ----------

// A line that leads in to the ones under it: "Best case:".
const LEADS_IN = /:$/
// A name and what it is: "Big O - an upper bound", "Key property: every cut has a light edge".
const MEANING = /^(.{1,60}?)(?: [-–—] |: )(.+)$/
// Where a sentence turns from what it is about to what it says of it.
const VERBS = new Set(('is are was were be means has have had can could must should may might will would does do did uses gives finds takes needs ' +
  'requires contains makes lets allows causes became began brought ended keeps holds works runs starts stops returns').split(' '))
/** The most words a name has, and a line too short to cut. */
const FEW = 6
/** The most lines taken as those under a line that leads in, when nothing but their order says so. */
const UNDER = 6

/** A line in two, its start and what finishes it, or null for one with nowhere to cut. */
function cutLine(text) {
  const words = text.split(' ')
  const verb = words.findIndex((word, i) => i > 0 && i < words.length - 2 && VERBS.has(word.toLowerCase()))
  const [, name, meaning] = MEANING.exec(text) ?? []
  const named = name ? name.split(' ').length : Infinity
  if (named <= FEW && (verb < 0 || verb >= named)) return [name, meaning]
  const at = verb > 0 ? verb + 1 : words.length > FEW ? Math.ceil(words.length / 3) : 0
  return at ? [words.slice(0, at).join(' '), words.slice(at).join(' ')] : null
}

/** The lines the line at `i`, which leads in, leads in to: those deeper than it, or with none deeper the next few. */
function linesUnder(lines, i) {
  const { heading, depth } = lines[i]
  const nested = lines[i + 1]?.depth > depth
  const under = []
  for (let j = i + 1; j < lines.length && (nested || under.length < UNDER); j++) {
    const line = lines[j]
    if (line.picture || line.heading !== heading) break
    if (nested ? line.depth <= depth : line.depth < depth || LEADS_IN.test(line.text)) break
    under.push(line)
  }
  return under
}

/**
 * Cards for the missed lines (`missed`, a Set of ids), cut from the lines themselves: under its heading, a line that leads
 * in to others asks for them all, a name for what it is and a sentence for how it ends. Lines too short to cut are asked
 * for together, by their heading.
 */
export function cutCards(lines, missed) {
  const cards = new Map() // by its words, so the same card twice is one
  const short = new Map() // heading -> the card of its lines too short to cut
  const add = (front, back, own) => {
    const card = { front: front.slice(0, FRONT_MAX), back: back.slice(0, BACK_MAX), points: own.map(line => line.id) }
    const key = oneLine(`${front} ${back}`).toLowerCase()
    if (cards.has(key)) cards.get(key).points.push(...card.points)
    else cards.set(key, card)
    return card
  }
  const start = (line, words) => `${line.heading}\n${words}…`
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.picture) continue
    const under = LEADS_IN.test(line.text) ? linesUnder(lines, i) : []
    const words = line.text.replace(LEADS_IN, '')
    if (under.length) {
      const own = [line, ...under].filter(l => missed.has(l.id))
      if (own.length) add(start(line, words), under.map(l => l.text).join('\n'), own)
      i += under.length
      continue
    }
    if (!missed.has(line.id)) continue
    const cut = cutLine(words)
    const together = short.get(line.heading)
    if (cut) add(start(line, cut[0]), cut[1], [line])
    else if (together) {
      together.back = `${together.back}\n${words}`.slice(0, BACK_MAX)
      together.points.push(line.id)
    } else short.set(line.heading, add(line.heading, words, [line]))
  }
  return [...cards.values()]
}
