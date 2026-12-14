// Preview data: one account, his subjects, a few real-looking notes, a template and some history so every screen has
// something to show. Live, subjects come from Tidal and notes from Notes; none of this runs there.
const DAY = 86_400_000

const SUBJECTS = [
  ['CSC2031', 'Security Programming', '#f472b6', '2027-01-14'],
  ['CSC2032', 'Algorithm Design and Analysis', '#60a5fa', '2027-01-08'],
  ['CSC2033', 'Software Engineering Team Project', '#a78bfa', null],
  ['CSC2034', 'Contemporary Topics in Computing', '#fbbf24', null],
  ['CSC2035', 'Software Systems Design and Implementation', '#34d399', '2027-01-20'],
]

const h = (text, level = 2) => ({ type: 'heading', level, text })
const p = (text, keyFact) => ({ type: 'para', text, ...(keyFact ? { keyFact: true } : {}) })
const b = (text, keyFact, depth = 0) => ({ type: 'bullet', text, depth, ...(keyFact ? { keyFact: true } : {}) })
const img = (src, caption, keyFact) => ({ type: 'image', src, caption, ...(keyFact ? { keyFact: true } : {}) })

const NOTES = {
  CSC2032: [
    ['Week 6: Shortest paths', [
      h("Dijkstra's algorithm"),
      p('Finds the shortest path from one source to every other vertex in a graph with non-negative edge weights.', true),
      b('Keep a distance for every vertex: 0 for the source, infinity for the rest.'),
      b('Repeatedly take the unvisited vertex with the smallest distance, using a min-priority queue.'),
      b('Relax each outgoing edge: if dist[u] + w(u, v) < dist[v], update dist[v] and set prev[v] = u.', true),
      b('A vertex is final once it leaves the queue; its distance never changes again.'),
      b('Running time O((V + E) log V) with a binary heap.', true),
      img('/demo/dijkstra.svg', 'Worked example from the lecture: distances after each step'),
      h('Bellman-Ford'),
      p('Handles negative edge weights and detects negative cycles.', true),
      b('Relax every edge V - 1 times.'),
      b('If any edge can still be relaxed on pass V, the graph has a negative cycle.', true),
      b('Running time O(VE).'),
      h('Choosing one'),
      b("Non-negative weights: Dijkstra, it's faster."),
      b('Negative weights or cycle detection needed: Bellman-Ford.'),
    ]],
    ['Week 2: Asymptotic analysis', [
      h('Big-O notation'),
      p('f(n) is O(g(n)) if there are constants c > 0 and n0 such that f(n) <= c g(n) for all n >= n0.', true),
      b('Big-O is an upper bound, Big-Omega a lower bound, Big-Theta both.', true),
      b('Drop constants and lower-order terms: 3n^2 + 5n is O(n^2).'),
      h('The master theorem'),
      p('For T(n) = aT(n/b) + f(n), compare f(n) with n^(log_b a).', true),
      b('f(n) smaller: T(n) = Theta(n^(log_b a)).'),
      b('Same size: T(n) = Theta(n^(log_b a) log n).'),
      b('f(n) bigger (and regular): T(n) = Theta(f(n)).'),
      b('Merge sort: a = 2, b = 2, f(n) = n, so Theta(n log n).', true),
    ]],
  ],
  CSC2031: [
    ['Week 4: Injection attacks', [
      h('SQL injection'),
      p('Untrusted input is joined into a query string, so the input can change the structure of the query.', true),
      b("Classic example: ' OR '1'='1 turns a login check into one that is always true."),
      b('Can read, change or delete data, and sometimes run commands on the database server.'),
      h('Prevention'),
      b('Parameterised queries (prepared statements): the query and the data are sent separately.', true),
      b('Least privilege for the database account the app uses.'),
      b('Validate input against an allow list, never only a block list.'),
      b('Stored procedures help only if they do not build SQL from strings inside.'),
      h('Cross-site scripting (XSS)'),
      p('Attacker-controlled script runs in another user\'s browser in the context of the site.', true),
      b('Stored, reflected and DOM-based.'),
      b('Encode output for its context, and set a Content Security Policy.', true),
    ]],
  ],
  CSC2035: [
    ['Week 3: The transport layer', [
      h('TCP'),
      p('Connection-oriented, reliable, ordered byte stream with flow and congestion control.', true),
      b('Three-way handshake: SYN, SYN-ACK, ACK.', true),
      img('/demo/handshake.svg', 'Three-way handshake'),
      b('Sequence numbers and acknowledgements give reliability and ordering.'),
      b('Flow control: the receiver advertises a window so the sender cannot overwhelm it.', true),
      h('UDP'),
      p('Connectionless and unreliable: no handshake, no retransmission, no ordering.', true),
      b('Low overhead, so it suits streaming, games and DNS.'),
      b('In Java: DatagramSocket and DatagramPacket.'),
    ]],
  ],
}

const TEMPLATE = ['Cryptography basics', 'CSC2031', [
  ['Symmetric encryption', 'One shared key encrypts and decrypts. Fast. Problem: sharing the key safely. AES is the standard.'],
  ['Asymmetric encryption', 'Public key encrypts, private key decrypts. Slow, so used to exchange a symmetric key. RSA and elliptic curves.'],
  ['Hash function properties', 'Pre-image resistance. Second pre-image resistance. Collision resistance.'],
  ['Storing passwords', 'Never store them in plain text. Use a slow salted hash such as bcrypt, scrypt or Argon2.'],
  ['Digital signature', 'Hash the message, sign the hash with the private key. Anyone verifies with the public key.'],
]]

function sentences(text) {
  return text.split(/(?<=[.!?])\s+(?=[A-Z0-9'"(])/).map(s => s.trim()).filter(Boolean)
}

export function notePoints(title, blocks) {
  const points = []
  let heading = title
  blocks.forEach((bl, i) => {
    if (bl.type === 'heading') { heading = bl.text; return }
    if (bl.type === 'image') { points.push({ id: `b${i}`, kind: 'whole', heading, text: bl.caption || 'Picture', image: bl.src }); return }
    const parts = bl.type === 'para' ? sentences(bl.text) : [bl.text]
    parts.forEach((t, j) => points.push({ id: parts.length > 1 ? `b${i}s${j}` : `b${i}`, kind: 'text', heading, text: t }))
  })
  return points
}

export function seedPreview(db) {
  if (db.get('select count(*) as n from accounts').n) return
  const now = Date.now()
  db.tx(() => {
    const account = Number(db.run('insert into accounts (username, display_name, created) values (?, ?, ?)', 'nathaniel', 'Nathaniel', now).lastInsertRowid)
    const subject = {}
    for (const [code, name, colour, exam] of SUBJECTS) {
      subject[code] = Number(db.run('insert into subjects (account_id, code, name, colour, exam_date) values (?, ?, ?, ?, ?)',
        account, code, name, colour, exam).lastInsertRowid)
    }
    const notes = {}
    for (const [code, list] of Object.entries(NOTES)) {
      for (const [title, blocks] of list) {
        notes[title] = Number(db.run(`insert into sources (account_id, subject_id, kind, title, content, created, updated) values (?, ?, 'note', ?, ?, ?, ?)`,
          account, subject[code], title, JSON.stringify({ blocks }), now - 20 * DAY, now - 20 * DAY).lastInsertRowid)
      }
    }
    const [tTitle, tCode, prompts] = TEMPLATE
    const templateId = Number(db.run(`insert into sources (account_id, subject_id, kind, title, content, created, updated) values (?, ?, 'template', ?, ?, ?, ?)`,
      account, subject[tCode], tTitle, JSON.stringify({ prompts: prompts.map(([prompt, answer]) => ({ prompt, answer })) }), now - 5 * DAY, now - 5 * DAY).lastInsertRowid)

    const topic = (code, sourceId, kind, name, selection, points) => Number(db.run(
      `insert into topics (account_id, subject_id, source_id, source_kind, name, selection, points, created, updated) values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      account, subject[code], sourceId, kind, name, JSON.stringify(selection), JSON.stringify(points), now - 30 * DAY, now - 30 * DAY).lastInsertRowid)

    const section = (code, title, headingName) => {
      const blocks = NOTES[code].find(([t]) => t === title)[1]
      const start = blocks.findIndex(bl => bl.type === 'heading' && bl.text === headingName)
      let end = blocks.findIndex((bl, i) => i > start && bl.type === 'heading' && bl.level <= blocks[start].level)
      if (end < 0) end = blocks.length
      return notePoints(title, blocks).filter(pt => { const i = Number(pt.id.match(/^b(\d+)/)[1]); return i > start && i < end })
    }
    const whole = (code, title) => notePoints(title, NOTES[code].find(([t]) => t === title)[1])

    // Sittings: [days ago, [scores of each round as fractions], kinds]
    const history = (topicId, points, sittings) => {
      for (const [daysAgo, rounds] of sittings) {
        const started = now - daysAgo * DAY
        const sid = Number(db.run('insert into sittings (account_id, topic_id, started, ended, seconds) values (?, ?, ?, ?, ?)',
          account, topicId, started, started + 900_000, 600 + rounds.length * 300).lastInsertRowid)
        rounds.forEach(([kind, frac], k) => {
          const subset = kind === 'missed' ? points.slice(0, Math.max(1, Math.round(points.length * 0.4))) : points
          const results = {}
          let got = 0
          subset.forEach((pt, i) => { const v = (i + k * 2) % subset.length < Math.round(frac * subset.length) ? 1 : 0; results[pt.id] = v; got += v })
          db.run(`insert into rounds (sitting_id, n, kind, mode, attempt, results, got, total, created) values (?, ?, ?, 'typed', '', ?, ?, ?, ?)`,
            sid, k + 1, kind, JSON.stringify(results), got, subset.length, started + (k + 1) * 240_000)
        })
      }
    }

    const dij = section('CSC2032', 'Week 6: Shortest paths', "Dijkstra's algorithm")
    history(topic('CSC2032', notes['Week 6: Shortest paths'], 'note', "Dijkstra's algorithm", { note: notes['Week 6: Shortest paths'], headings: ["Dijkstra's algorithm"] }, dij),
      dij, [[16, [['full', 0.3], ['missed', 0.5], ['full', 0.55]]], [9, [['full', 0.45], ['full', 0.7], ['full', 0.85]]], [3, [['full', 0.45], ['hints', 0.75], ['full', 0.72]]]])

    const bf = section('CSC2032', 'Week 6: Shortest paths', 'Bellman-Ford')
    history(topic('CSC2032', notes['Week 6: Shortest paths'], 'note', 'Bellman-Ford', { note: notes['Week 6: Shortest paths'], headings: ['Bellman-Ford'] }, bf),
      bf, [[18, [['full', 0.5], ['full', 1]]]])

    const asym = whole('CSC2032', 'Week 2: Asymptotic analysis')
    history(topic('CSC2032', notes['Week 2: Asymptotic analysis'], 'note', 'Asymptotic analysis', { note: notes['Week 2: Asymptotic analysis'], headings: null }, asym),
      asym, [[24, [['full', 0.6], ['full', 0.8]]], [12, [['full', 0.82], ['full', 0.9]]]])

    const sqli = whole('CSC2031', 'Week 4: Injection attacks')
    history(topic('CSC2031', notes['Week 4: Injection attacks'], 'note', 'Injection attacks', { note: notes['Week 4: Injection attacks'], headings: null }, sqli),
      sqli, [[6, [['full', 0.45], ['missed', 0.6]]]])

    const tcp = whole('CSC2035', 'Week 3: The transport layer')
    history(topic('CSC2035', notes['Week 3: The transport layer'], 'note', 'The transport layer', { note: notes['Week 3: The transport layer'], headings: null }, tcp),
      tcp, [[22, [['full', 0.55], ['full', 0.8], ['full', 0.92]]]])

    const tpoints = []
    prompts.forEach(([prompt, answer], i) => sentences(answer).forEach((t, j) => tpoints.push({ id: `p${i}s${j}`, kind: 'text', heading: prompt, text: t })))
    topic('CSC2031', templateId, 'template', tTitle, { prompts: null }, tpoints)
  })
}
