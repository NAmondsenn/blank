// The sample sky: a made-up account with three subjects, their exams, notes and templates, and 28 topics as stars at
// the Stars mockup's places. Each star's sittings are worked back from the stage it should be in, relative to when it
// is seeded, so the sky reads the same whenever that is. Live, subjects and exams come from Tidal and notes from Notes;
// only the sample account gets any of this.
import { DAY, starState, sittingScore } from './stars.mjs'
import { subjectSlot } from './sky.mjs'
import { weekStart } from './stats.mjs'
import { ensureSky } from './sky-data.mjs'
import { splitSubjectName } from './tidal-sync.mjs'

const HOUR = 3_600_000
const MINUTE = 60_000

// The sample's colours: its three subjects take the first three, and a subject added to a sample the first one none of
// its subjects has. Light enough to read on the night sky as they are, each its own hue.
export const SAMPLE_COLOURS = [
  '#45e6cf', '#56e896', '#b592ff', '#5cc8ff', '#ffd75e', '#ff8ad8', '#ff8a80', '#7aa2ff', '#d4ec6a', '#e08cff', '#ffb26b', '#ff7aa8',
]
/** The most subjects a sample may have: one for each of its colours. */
export const SAMPLE_SUBJECTS = SAMPLE_COLOURS.length

// In sky slot order: the first takes the big region on the left, the others the two on the right.
const SUBJECTS = [
  ['CSC2032', 'Algorithm Design and Analysis', SAMPLE_COLOURS[0]],
  ['CSC2031', 'Security Programming', SAMPLE_COLOURS[1]],
  ['CSC2035', 'Software Systems Design and Implementation', SAMPLE_COLOURS[2]],
]

// [subject, kind, name, days from today, [hour, minute], minutes long, location, notes]
const EXAMS = [
  ['CSC2032', 'exam', 'CSC2032 written exam', 30, [9, 30], 120, 'Exam hall to be confirmed',
    'Closed book. Section A short answers, section B two long questions.'],
  ['CSC2035', 'exam', 'CSC2035 written exam', 38, [14, 0], 120, 'Exam hall to be confirmed', 'Answer three questions out of four.'],
  ['CSC2031', 'coursework', 'Secure web application coursework', 20, [14, 0], null, '', 'Code and a short report, handed in online.'],
]

const h = (text, level = 2) => ({ type: 'heading', level, text })
const p = (text, keyFact) => ({ type: 'para', text, ...(keyFact ? { keyFact: true } : {}) })
const b = (text, keyFact, depth = 0) => ({ type: 'bullet', text, depth, ...(keyFact ? { keyFact: true } : {}) })
const img = (src, caption, keyFact) => ({ type: 'image', src, caption, ...(keyFact ? { keyFact: true } : {}) })

const NOTES = {
  CSC2032: [
    ['Week 2: Asymptotic analysis', [
      h('Big-O notation'),
      p('f(n) is O(g(n)) if there are constants c > 0 and n0 such that f(n) <= c g(n) for all n >= n0.', true),
      b('Big-O is an upper bound, Big-Omega a lower bound, Big-Theta both.', true),
      b('Drop constants and lower-order terms: 3n^2 + 5n is O(n^2).'),
      b('Common orders, slowest growing first: 1, log n, n, n log n, n^2, 2^n, n!.'),
      b('The base of a logarithm only changes a constant factor, so O(log n) needs no base.'),
      b('Binary search is O(log n) because each step halves what is left.'),
      b('Two nested loops over n items are O(n^2).'),
      b('Worst case is the usual measure; average case needs an assumption about the input.'),
      h('The master theorem'),
      p('For T(n) = aT(n/b) + f(n), compare f(n) with n^(log_b a).', true),
      b('f(n) polynomially smaller: T(n) = Theta(n^(log_b a)).'),
      b('Same order: T(n) = Theta(n^(log_b a) log n).'),
      b('f(n) polynomially bigger, and regular: T(n) = Theta(f(n)).'),
      b('Merge sort: a = 2, b = 2, f(n) = n, so Theta(n log n).', true),
    ]],
    ['Week 3: Divide and conquer', [
      h('Divide and conquer'),
      p('Split a problem into smaller problems of the same kind, solve those recursively, then combine their answers.', true),
      b('The base case is small enough to solve directly.'),
      b('Merge sort halves the array, sorts each half and merges them in O(n).'),
      b('Merge sort is Theta(n log n) in every case and is stable.', true),
      b('Quicksort partitions around a pivot: O(n log n) on average, O(n^2) in the worst case.'),
      b('Binary search is divide and conquer with one subproblem: T(n) = T(n/2) + O(1).'),
      b('The running time comes from a recurrence, often solved with the master theorem.'),
      b('Karatsuba multiplies two n-digit numbers with three half-size products instead of four: O(n^1.585).'),
    ]],
    ['Week 4: Heaps and hashing', [
      h('Heaps'),
      p('A binary max-heap is a complete binary tree in which every parent is at least as large as its children.', true),
      b('It is stored in an array: the children of index i are at 2i + 1 and 2i + 2.'),
      b('Insert: add at the end and sift up, O(log n).'),
      b('Remove the maximum: move the last item to the root and sift down, O(log n).'),
      b('Building a heap from n items bottom-up takes O(n).', true),
      b('Heapsort: build a heap, then remove the maximum n times. O(n log n), in place, not stable.'),
      h('Hashing'),
      p('A hash table maps each key to a slot with a hash function, giving O(1) average time to insert, find and delete.', true),
      b('A collision is two keys hashing to the same slot.'),
      b('Separate chaining keeps a list in each slot; open addressing probes for another free slot.'),
      b('Load factor = items / slots; when it gets too high, resize and rehash.'),
      b('The worst case is O(n) when keys pile into one slot, so a good hash spreads keys evenly.'),
    ]],
    ['Week 5: Greedy algorithms', [
      h('Greedy algorithms'),
      p('A greedy algorithm takes the choice that looks best at each step and never goes back on it.', true),
      b('It is only correct when the problem has the greedy-choice property and optimal substructure.'),
      b('Prove it with an exchange argument: swap the greedy choice into an optimal solution without making it worse.'),
      b('Activity selection: always take the activity that finishes first.'),
      b('Huffman coding builds an optimal prefix code by merging the two least frequent symbols.'),
      b('Greedy works for fractional knapsack but not for 0/1 knapsack.'),
      h('Minimum spanning trees'),
      p('A minimum spanning tree connects every vertex of a connected, weighted, undirected graph with the least total edge weight.', true),
      b('It has exactly V - 1 edges and no cycles.'),
      b('Cut property: the lightest edge crossing any cut belongs to some minimum spanning tree.'),
      b("Kruskal's: sort the edges, then add each one that doesn't make a cycle, checked with union-find."),
      b("Kruskal's runs in O(E log E)."),
      b("Prim's grows one tree from a start vertex, always adding the cheapest edge that leaves it."),
      b("Prim's with a binary heap runs in O(E log V)."),
    ]],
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
    ['Week 8: Network flow', [
      h('Flow networks'),
      p('A flow network is a directed graph with a capacity on each edge, a source s and a sink t.', true),
      b('The flow on an edge never exceeds its capacity.'),
      b('Flow into every vertex equals flow out of it, apart from s and t.'),
      b('The residual graph shows how much more each edge can carry, with back edges that can undo flow.'),
      b('Ford-Fulkerson: while there is an augmenting path from s to t in the residual graph, push flow along it.'),
      b('Edmonds-Karp finds the shortest augmenting path with BFS: O(VE^2).'),
      b('Max-flow min-cut: the largest flow equals the capacity of the smallest s-t cut.', true),
    ]],
    ['Week 9: Dynamic programming', [
      h('Dynamic programming'),
      p('Dynamic programming solves a problem from the answers to overlapping subproblems, working each one out only once.', true),
      b('It needs optimal substructure and overlapping subproblems.'),
      b('Top down: recursion with memoisation. Bottom up: fill a table in order.'),
      b('Steps: define the subproblem, write the recurrence, choose the order to fill the table.'),
      b('Fibonacci drops from exponential time to O(n) once each value is stored.'),
      b('Longest common subsequence: an m by n table, O(mn) time.'),
      b('0/1 knapsack: O(nW) time, which is pseudo-polynomial.'),
      b('Keep the choice made at each step to rebuild the solution, not just its value.'),
    ]],
    ['Week 10: NP-completeness', [
      h('P and NP'),
      p('P is the set of decision problems solvable in polynomial time; NP is the set whose yes answers can be checked in polynomial time.', true),
      b('A problem is NP-hard if every problem in NP reduces to it in polynomial time.'),
      b('NP-complete means both in NP and NP-hard.', true),
      b('SAT was the first problem shown to be NP-complete (the Cook-Levin theorem).'),
      b('To show a problem is NP-complete: show it is in NP, then reduce a known NP-complete problem to it.'),
      b('Whether P = NP is still unsolved.'),
    ]],
  ],
  CSC2031: [
    ['Week 2: Authentication and access control', [
      h('Authentication'),
      p('Authentication checks who someone is; authorisation decides what they may do.', true),
      b('Factors: something you know, something you have, something you are.'),
      b('Multi-factor authentication needs two or more different kinds of factor.'),
      b('Store passwords with a slow, salted hash such as bcrypt, scrypt or Argon2.', true),
      b('A unique salt for each password defeats precomputed rainbow tables.'),
      b('Rate limits and lockouts slow down online guessing.'),
      b('Session tokens must be long, random and sent only over HTTPS.'),
      h('Access control'),
      p('Access control decides which subjects (users and processes) may do which operations on which objects.', true),
      b('Least privilege: give each user and program only the rights it needs.', true),
      b('Discretionary access control: the owner of an object decides who may use it, as with Unix file permissions.'),
      b('Mandatory access control: a central policy sets labels that users cannot change.'),
      b('Role-based access control: permissions go to roles, and users are given roles.'),
      b('An access control list keeps permissions with each object; a capability list keeps them with each subject.'),
    ]],
    ['Week 4: Injection attacks', [
      h('SQL injection'),
      p('Untrusted input is joined into a query string, so the input can change the structure of the query.', true),
      b("Classic example: ' OR '1'='1 turns a login check into one that is always true."),
      b('It can read, change or delete data, and sometimes run commands on the database server.'),
      h('Prevention'),
      b('Parameterised queries (prepared statements): the query and the data are sent separately.', true),
      b('Least privilege for the database account the app uses.'),
      b('Validate input against an allow list, never only a block list.'),
      b('Stored procedures help only if they do not build SQL from strings inside.'),
      h('Cross-site scripting (XSS)'),
      p("Attacker-controlled script runs in another user's browser in the context of the site.", true),
      b('Stored: the script is saved on the server, for example in a comment, and served to everyone who views it.'),
      b('Reflected: the script comes in the request, for example a search term echoed back in the page.'),
      b("DOM-based: the page's own script writes untrusted data into the page."),
      b('Encode output for its context: HTML, attribute, JavaScript or URL.', true),
      b('A Content Security Policy limits which scripts can run, and HttpOnly cookies keep session cookies out of reach of script.'),
    ]],
    ['Week 6: Memory safety', [
      h('Buffer overflows'),
      p('A buffer overflow writes past the end of a buffer and overwrites the memory next to it.', true),
      b('C and C++ do no bounds checking, so functions such as gets and strcpy are dangerous.'),
      b('On the stack, an overflow can overwrite the saved return address and send execution elsewhere.', true),
      b('Stack canaries: a value placed before the return address and checked before the function returns.'),
      b('A non-executable stack (NX, DEP) stops injected code from running there.'),
      b('Address space layout randomisation (ASLR) makes addresses hard to guess.'),
      b('Return-oriented programming chains together code already in memory to get round NX.'),
      b('Prevention: check lengths, use bounded functions such as fgets and snprintf, or use a memory-safe language.'),
    ]],
    ['Week 8: Secure design', [
      h('Threat modelling'),
      p('Threat modelling works out what could go wrong with a system before it is built or changed.', true),
      b('Four questions: what are we working on, what can go wrong, what are we going to do about it, did we do a good job?'),
      b('STRIDE: spoofing, tampering, repudiation, information disclosure, denial of service, elevation of privilege.', true),
      b('Data flow diagrams show processes, data stores, external entities and trust boundaries.'),
      b('Threats gather where data crosses a trust boundary.'),
      b("Attack trees break an attacker's goal down into the steps that could reach it."),
      b('Rank each threat by likelihood and impact to decide what to fix first.'),
      h('Secure coding'),
      p('Treat all input as untrusted until it has been checked.', true),
      b('Check input against an allow list of what is expected, not a block list of what is bad.'),
      b('Fail safely: an error should deny access, not grant it.'),
      b('Keep details out of error messages, such as stack traces and SQL.'),
      b('Keep secrets out of source code and logs.'),
      b('Use well-tested libraries for cryptography instead of writing your own.'),
      b('Keep dependencies up to date and check them for known vulnerabilities.'),
      b('Defence in depth: several layers, so one failure is not enough for an attack.'),
    ]],
  ],
  CSC2035: [
    ['Week 1: Requirements', [
      h('Requirements'),
      p('A requirement says what a system must do or a quality it must have.', true),
      b('Functional requirements say what the system does, for example "a user can reset their password".'),
      b('Non-functional requirements are qualities such as performance, security and usability.'),
      b('A good requirement is clear, testable and has only one meaning.'),
      b('User story: as a (kind of user), I want (some goal) so that (some reason).', true),
      b("MoSCoW priorities: must have, should have, could have, won't have this time."),
      b('Elicitation: interviews, questionnaires, observation and prototypes.'),
      b('Validation checks that the requirements describe what the stakeholders actually need.'),
    ]],
    ['Week 2: UML class diagrams', [
      h('Class diagrams'),
      p('A class diagram shows classes with their attributes and operations, and the relationships between them.', true),
      b('Visibility: + public, - private, # protected, ~ package.'),
      b('Association is a plain line, with multiplicities such as 1 and 0..* at its ends.'),
      b('Generalisation (inheritance) is a solid line with a hollow triangle at the parent.', true),
      b('Aggregation is a hollow diamond; composition is a filled diamond, and the part cannot outlive the whole.'),
      b('Realising an interface is a dashed line with a hollow triangle.'),
    ]],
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
    ['Week 4: Sockets in Java', [
      h('Sockets'),
      p('A socket is one end of a two-way connection between programs over a network, named by an IP address and a port.', true),
      b('The server opens a ServerSocket on a port and calls accept(), which blocks until a client connects.'),
      b("The client opens a Socket with the server's host name and port."),
      b('Each side reads with getInputStream() and writes with getOutputStream().'),
      b('Close sockets when you are done, for example with try-with-resources.'),
      b('A server that handles many clients gives each connection its own thread, or uses a thread pool.', true),
    ]],
    ['Week 6: Concurrency', [
      h('Threads and locks'),
      p("A thread is an independent path of execution that shares its process's memory with the other threads.", true),
      b('Make one by extending Thread or passing a Runnable to a Thread, then call start(), not run().'),
      b('join() waits for a thread to finish.'),
      b("synchronized on a method or block lets only one thread at a time hold an object's lock.", true),
      b('ReentrantLock does the same with explicit lock() and unlock(), with unlock() in a finally block.'),
      b('volatile makes writes to a field visible to other threads, but does not make count++ atomic.'),
      b('wait() gives up the lock until notify() or notifyAll(); call it in a loop that checks the condition again.'),
      b('An ExecutorService runs tasks on a pool of reusable threads.'),
      h('Concurrency hazards'),
      p('A race condition is when the result depends on how threads happen to be scheduled, such as two threads doing count++ at once.', true),
      b('Deadlock: threads each hold a lock and wait for one another, so none can go on.', true),
      b('Prevent deadlock by always taking locks in the same order.'),
      b('Livelock: threads keep reacting to each other and make no progress. Starvation: one thread never gets a turn.'),
    ]],
    ['Week 8: Testing', [
      h('Testing strategies'),
      p('Unit tests check one small piece on its own; integration tests check that pieces work together; system tests check the whole.', true),
      b('Black-box testing works from the specification; white-box testing works from the code.'),
      b('Equivalence partitioning and boundary value analysis pick a few inputs that stand for many.'),
      b('Regression tests run earlier tests again to catch changes that break what used to work.'),
      b('Test-driven development: write a failing test, make it pass, then refactor.', true),
    ]],
  ],
}

// [title, subject, [prompt, answer]...]
const TEMPLATES = [
  ['Cryptography basics', 'CSC2031', [
    ['Symmetric encryption', 'One shared key encrypts and decrypts. AES is the standard.'],
    ['Asymmetric encryption', 'The public key encrypts and only the private key decrypts. It is slow, so it is used to exchange a symmetric key.'],
    ['Hash function properties', 'Pre-image resistance, second pre-image resistance and collision resistance.'],
    ['Storing passwords', 'Use a slow salted hash such as bcrypt, scrypt or Argon2.'],
    ['Digital signatures', 'Sign a hash of the message with the private key. Anyone can check it with the public key.'],
  ]],
  ['Design patterns', 'CSC2035', [
    ['Singleton', 'Makes sure a class has only one instance and gives one global point of access to it.'],
    ['Factory method', 'Lets subclasses decide which class to create.'],
    ['Observer', 'When one object changes state, every object that depends on it is told.'],
    ['Strategy', 'Puts each algorithm in its own class so they can be swapped at run time.'],
    ['Adapter', 'Converts the interface of a class into the one a client expects.'],
    ['Decorator', 'Adds behaviour to an object by wrapping it, without changing its class.'],
    ['Composite', 'Treats single objects and groups of objects the same way, as a tree.'],
    ['Model-view-controller', 'Keeps the data, the way it is shown and the handling of input apart.'],
  ]],
]

// Every star: [name, subject, source, headings (null for all of it), x, y, history or null when not lit yet]. The mockup
// gives the places; the history gives the stage. A history lists its sittings as [days after the one before, rounds,
// minutes], each round f (full), m (on the points just missed) or h (with hints) with the number of points got, and
// says where the last sitting falls: `ago` days before now, so the star has `left` days of life, so it went supernova
// `nova` hours ago, or as this week's sitting number `week` (0 the oldest of five). Sittings before this week end more
// than seven days ago, whatever day it is. `seen`: he has been shown its supernova.
const STARS = [
  ['Bellman-Ford', 'CSC2032', 'Week 6: Shortest paths', ['Bellman-Ford'], 560, 520,
    { at: { left: 2.2 }, s: [[0, 'f2 f3'], [6, 'f4'], [12, 'f4'], [20, 'f2 m1']] }],
  ["Dijkstra's algorithm", 'CSC2032', 'Week 6: Shortest paths', ["Dijkstra's algorithm"], 430, 420,
    { at: { week: 4 }, s: [[0, 'f2 m1 f4'], [5, 'f5 f6'], [9, 'f6'], [19, 'f4 f6', 31]] }],
  ['Asymptotic analysis', 'CSC2032', 'Week 2: Asymptotic analysis', ['Big-O notation'], 300, 330,
    { at: { ago: 8 }, s: [[0, 'f5 f7'], [4, 'f7 f8'], [11, 'f8'], [23, 'f7']] }],
  ['Hashing', 'CSC2032', 'Week 4: Heaps and hashing', ['Hashing'], 240, 760,
    { at: { week: 1 }, s: [[0, 'f3 f5'], [5, 'f4 f5'], [8, 'f5'], [16, 'f4 f5', 22]] }],
  ['Greedy algorithms', 'CSC2032', 'Week 5: Greedy algorithms', ['Greedy algorithms'], 520, 330,
    { at: { ago: 7.5 }, s: [[0, 'f3 f5'], [6, 'f6'], [12, 'f6'], [24, 'f4']] }],
  ['Divide and conquer', 'CSC2032', 'Week 3: Divide and conquer', null, 650, 400,
    { at: { ago: 11 }, s: [[0, 'f5 f6'], [5, 'f7 f8'], [9, 'f8'], [26, 'f6']] }],
  ['Heaps', 'CSC2032', 'Week 4: Heaps and hashing', ['Heaps'], 400, 820,
    { at: { ago: 10 }, s: [[0, 'f4 f5'], [6, 'f6'], [11, 'f6'], [22, 'f5']] }],
  ['Master theorem', 'CSC2032', 'Week 2: Asymptotic analysis', ['The master theorem'], 200, 470,
    { at: { ago: 12 }, s: [[0, 'f2 f3'], [5, 'f4 f5'], [7, 'f5'], [16, 'f3 m1']] }],
  ['Network flow', 'CSC2032', 'Week 8: Network flow', null, 700, 640,
    { at: { nova: 9 * 24 }, seen: true, s: [[0, 'f3 f5'], [9, 'f4 m1 f5']] }],
  ['Dynamic programming', 'CSC2032', 'Week 9: Dynamic programming', null, 330, 640, null],
  ['NP-completeness', 'CSC2032', 'Week 10: NP-completeness', null, 540, 760, null],
  ['Minimum spanning trees', 'CSC2032', 'Week 5: Greedy algorithms', ['Minimum spanning trees'], 760, 520, null],

  ['SQL injection', 'CSC2031', 'Week 4: Injection attacks', ['SQL injection', 'Prevention'], 1060, 220,
    { at: { week: 3 }, s: [[0, 'f3 f5'], [6, 'f5 f7'], [8, 'f7'], [40, 'f5 m2 f7', 48]] }],
  ['Authentication', 'CSC2031', 'Week 2: Authentication and access control', ['Authentication'], 1160, 130,
    { at: { ago: 8 }, s: [[0, 'f4 f6'], [7, 'f7'], [13, 'f7'], [20, 'f5']] }],
  ['Access control', 'CSC2031', 'Week 2: Authentication and access control', ['Access control'], 1100, 390,
    { at: { ago: 12 }, s: [[0, 'f4 f5'], [4, 'f6'], [14, 'f6'], [21, 'f3 f4']] }],
  ['Cross-site scripting', 'CSC2031', 'Week 4: Injection attacks', ['Cross-site scripting (XSS)'], 1260, 300,
    { at: { nova: 3 }, s: [[0, 'f3 f4'], [5, 'f6'], [10, 'f6'], [25, 'f3 m1']] }],
  ['Buffer overflows', 'CSC2031', 'Week 6: Memory safety', null, 1400, 150,
    { at: { nova: 21 * 24 }, seen: true, s: [[0, 'f2 m1 f4']] }],
  ['Cryptography basics', 'CSC2031', 'Cryptography basics', null, 960, 330, null],
  ['Threat modelling', 'CSC2031', 'Week 8: Secure design', ['Threat modelling'], 1300, 450, null],
  ['Secure coding', 'CSC2031', 'Week 8: Secure design', ['Secure coding'], 1440, 330, null],

  ['Sockets in Java', 'CSC2035', 'Week 4: Sockets in Java', null, 1300, 700,
    { at: { week: 0 }, s: [[0, 'f4 f6'], [6, 'f6'], [10, 'f6'], [7.5, 'f6', 12]] }],
  ['Design patterns', 'CSC2035', 'Design patterns', null, 1080, 800,
    { at: { week: 2 }, s: [[0, 'f5 f7'], [4.5, 'f7 f8'], [10, 'f7'], [10, 'f8', 17]] }],
  ['Threads and locks', 'CSC2035', 'Week 6: Concurrency', ['Threads and locks'], 1180, 620,
    { at: { ago: 7.5 }, s: [[0, 'f3 f5'], [5, 'f7'], [12, 'f8'], [22, 'f5 f6']] }],
  ['UML class diagrams', 'CSC2035', 'Week 2: UML class diagrams', null, 1200, 860,
    { at: { ago: 9 }, s: [[0, 'f4 f5'], [4, 'f6'], [9, 'f6'], [25, 'f5']] }],
  ['The transport layer', 'CSC2035', 'Week 3: The transport layer', null, 1020, 640,
    { at: { ago: 21 }, s: [[0, 'f5 f7 f8'], [6, 'f7 f8'], [13, 'f8']] }],
  ['Testing strategies', 'CSC2035', 'Week 8: Testing', null, 960, 880,
    { at: { ago: 14 }, s: [[0, 'f3 f4'], [8, 'f5'], [10, 'f5'], [30, 'f3']] }],
  ['Concurrency hazards', 'CSC2035', 'Week 6: Concurrency', ['Concurrency hazards'], 1400, 820,
    { at: { left: 4.2 }, s: [[0, 'f2 f3'], [7, 'f4'], [14, 'f3 m1']] }],
  ['Requirements', 'CSC2035', 'Week 1: Requirements', null, 1440, 640, null],
]

// ---------- points, as the page makes them (src/lib/points.ts) ----------

function sentences(text) {
  return text.split(/(?<=[.!?])\s+(?=[A-Z0-9'"(])/).map(s => s.trim()).filter(Boolean)
}

export function notePoints(title, blocks, headings) {
  const ranges = []
  blocks.forEach((bl, i) => {
    if (bl.type !== 'heading') return
    let end = blocks.findIndex((x, j) => j > i && x.type === 'heading' && x.level <= bl.level)
    if (end < 0) end = blocks.length
    ranges.push({ index: i, text: bl.text, end })
  })
  const keep = i => !headings || ranges.some(r => headings.includes(r.text) && i > r.index && i < r.end)
  const points = []
  let heading = title
  blocks.forEach((bl, i) => {
    if (bl.type === 'heading') { heading = bl.text; return }
    if (!keep(i)) return
    if (bl.type === 'image') { points.push({ id: `b${i}`, kind: 'whole', heading, text: bl.caption || 'Picture', image: bl.src }); return }
    const parts = bl.type === 'para' ? sentences(bl.text) : [bl.text]
    parts.forEach((t, j) => points.push({ id: parts.length > 1 ? `b${i}s${j}` : `b${i}`, kind: 'text', heading, text: t }))
  })
  return points
}

function templatePoints(prompts) {
  return prompts.flatMap(([prompt, answer], i) => sentences(answer).map((t, j) => ({ id: `p${i}s${j}`, kind: 'text', heading: prompt, text: t })))
}

// ---------- histories ----------

// 'f2 m1 f4' as rounds.
const parseRounds = text => text.split(' ').map(r => ({ kind: { f: 'full', m: 'missed', h: 'hints' }[r[0]], got: Number(r.slice(1)) }))

// A stable number in [0, 1) from text, so a topic's hard points are the same ones each time.
function unit(text) {
  let x = 2166136261
  for (let i = 0; i < text.length; i++) x = Math.imul(x ^ text.charCodeAt(i), 16777619)
  return (x >>> 0) / 4294967296
}

// A round's marks: the `got` easiest of the points it covers. Each point's difficulty is fixed for its topic, with a
// little wobble from round to round, so the most missed points read true.
function marks(topic, points, got, salt) {
  if (got > points.length) throw new Error(`${topic}: ${got} got of ${points.length}`)
  const order = points.map(pt => ({ id: pt.id, d: unit(topic + pt.id) + 0.3 * unit(salt + pt.id) })).sort((a, b) => a.d - b.d)
  return Object.fromEntries(order.map((o, i) => [o.id, i < got ? 1 : 0]))
}

// This week's five sittings end at ordinary hours in the week so far, newest last; early on a Monday, before there are
// five such times, they share out what there is of the week.
const HOURS = [[9, 0], [11, 0], [14, 0], [16, 30], [19, 0], [21, 30]]
function weekTimes(now, n) {
  const start = weekStart(now)
  const times = []
  for (const day = new Date(start); day.getTime() < now; day.setDate(day.getDate() + 1)) {
    for (const [hh, mm] of HOURS) {
      const t = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hh, mm).getTime()
      if (t <= now - 30 * MINUTE) times.push(t)
    }
  }
  if (times.length >= n) return times.slice(-n)
  return Array.from({ length: n }, (_, i) => Math.round(start + ((now - start) * (i + 1)) / (n + 1)))
}

// When each sitting of a history ended: the gaps between them as given, the last one where its anchor puts it.
function timeHistory(history, pointCount, now, week) {
  let t = 0
  const sittings = history.s.map(([gap, rounds, minutes]) => ({ t: (t += gap), rounds: parseRounds(rounds), minutes }))
  const last = sittings[sittings.length - 1]
  const scores = sittings.map(s => sittingScore({ ended: s.t * DAY }, s.rounds.map(r => ({ ...r, total: pointCount }))))
  const right = starState(scores, last.t * DAY) // just after the last sitting: life is its best round
  const lasts = right.life * right.lifeDays // days from the last sitting to its supernova
  const { ago, left, nova, week: k } = history.at
  const end = k != null ? week[k]
    : now - DAY * (ago ?? (left != null ? lasts - left : lasts + nova / 24))
  return sittings.map(s => ({ ...s, ended: Math.round(end - (last.t - s.t) * DAY) }))
}

// ---------- the sample ----------

// Fills a new, empty account with the sample sky as it stands at `now`.
export function seedSample(db, accountId, now) {
  const insert = (sql, ...params) => Number(db.run(sql, ...params).lastInsertRowid)
  db.tx(() => {
    const subject = {}
    SUBJECTS.forEach(([code, name, colour], slot) => {
      const { cx, cy, r } = subjectSlot(slot)
      subject[code] = insert('insert into subjects (account_id, code, name, colour, slot, sky_cx, sky_cy, sky_r) values (?, ?, ?, ?, ?, ?, ?, ?)',
        accountId, code, name, colour, slot, cx, cy, r)
    })

    const today = new Date(now)
    for (const [code, kind, name, inDays, [hh, mm], durationMin, location, notes] of EXAMS) {
      const at = new Date(today.getFullYear(), today.getMonth(), today.getDate() + inDays, hh, mm).getTime()
      db.run('insert into exams (account_id, subject_id, kind, name, at, location, notes, duration_min) values (?, ?, ?, ?, ?, ?, ?, ?)',
        accountId, subject[code], kind, name, at, location, notes, durationMin)
    }

    const sources = {}
    const written = now - 90 * DAY
    for (const [code, list] of Object.entries(NOTES)) {
      for (const [title, blocks] of list) {
        const id = insert(`insert into sources (account_id, subject_id, kind, title, content, item_count, created, updated) values (?, ?, 'note', ?, ?, ?, ?, ?)`,
          accountId, subject[code], title, JSON.stringify({ blocks }), blocks.length, written, written)
        sources[title] = { id, kind: 'note', points: headings => notePoints(title, blocks, headings) }
      }
    }
    for (const [title, code, prompts] of TEMPLATES) {
      const content = { prompts: prompts.map(([prompt, answer]) => ({ prompt, answer })) }
      const id = insert(`insert into sources (account_id, subject_id, kind, title, content, item_count, created, updated) values (?, ?, 'template', ?, ?, ?, ?, ?)`,
        accountId, subject[code], title, JSON.stringify(content), content.prompts.length, written, written)
      sources[title] = { id, kind: 'template', points: () => templatePoints(prompts) }
    }

    const week = weekTimes(now, 5)
    STARS.forEach(([name, code, sourceTitle, headings, x, y, history], i) => {
      const source = sources[sourceTitle]
      const points = source.points(headings)
      const sittings = history ? timeHistory(history, points.length, now, week) : []
      const created = sittings.length ? sittings[0].ended - 2 * DAY : now - (3 + (i % 9)) * DAY
      const selection = source.kind === 'note' ? { note: source.id, headings } : { prompts: null }
      const topicId = insert(`insert into topics (account_id, subject_id, source_id, source_kind, name, selection, points, point_count, created, updated, sky_x, sky_y)
        values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, accountId, subject[code], source.id, source.kind, name, JSON.stringify(selection),
      JSON.stringify(points), points.length, created, sittings.length ? sittings[sittings.length - 1].ended : created, x, y)

      const scores = []
      sittings.forEach((s, k) => {
        const minutes = s.minutes ?? Math.round(5 + 6 * s.rounds.length + 5 * unit(`${name}${k}`))
        const started = s.ended - minutes * MINUTE
        const sittingId = insert('insert into sittings (account_id, topic_id, started, ended, seconds) values (?, ?, ?, ?, ?)',
          accountId, topicId, started, s.ended, minutes * 60)
        let missed = points
        const rows = s.rounds.map((r, j) => {
          const over = r.kind === 'missed' ? missed : points
          const result = marks(name, over, r.got, `${k}.${j}`)
          missed = over.filter(pt => !result[pt.id])
          const row = { kind: r.kind, got: r.got, total: over.length, created: started + Math.round(((j + 1) / s.rounds.length) * minutes * MINUTE) }
          db.run(`insert into rounds (sitting_id, n, kind, mode, attempt, results, got, total, created) values (?, ?, ?, 'typed', '', ?, ?, ?, ?)`,
            sittingId, j + 1, row.kind, JSON.stringify(result), row.got, row.total, row.created)
          return row
        })
        scores.push(sittingScore({ ended: s.ended }, rows))
      })
      if (history?.seen) {
        db.run('update topics set nova_seen_at = ? where id = ?', starState(scores, now).novaAt + 6 * HOUR, topicId)
      }
    })
  })
}

/**
 * A subject added to a sample in New topic (`whole`, its name tidied and checked): made in Blank only, never in Tidal,
 * split into code and name as Tidal's are, in the first of the sample's colours none of its subjects has. A name the same
 * as one of its subjects' whole names, compared as Tidal compares names (any case), gives that subject back. Resolves to
 * { id } or, past SAMPLE_SUBJECTS, { status, error }.
 */
export function addSampleSubject(db, accountId, whole) {
  const subjects = db.all('select id, code, name, colour from subjects where account_id = ?', accountId)
  const same = subjects.find(s => (s.name ? `${s.code} ${s.name}` : s.code).toLowerCase() === whole.toLowerCase())
  if (same) return { id: same.id }
  if (subjects.length >= SAMPLE_SUBJECTS) return { status: 409, error: `The sample can have up to ${SAMPLE_SUBJECTS} subjects.` }
  const used = new Set(subjects.map(s => s.colour))
  const colour = SAMPLE_COLOURS.find(c => !used.has(c)) ?? SAMPLE_COLOURS[subjects.length % SAMPLE_COLOURS.length]
  const { code, name } = splitSubjectName(whole)
  const id = Number(db.run('insert into subjects (account_id, code, name, colour) values (?, ?, ?, ?)', accountId, code, name, colour).lastInsertRowid)
  ensureSky(db, accountId)
  return { id }
}
