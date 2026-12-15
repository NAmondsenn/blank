// SQLite through Node's built-in driver. One file, one connection, every statement prepared once.
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const SCHEMA = `
create table if not exists accounts (
  id integer primary key,
  username text not null unique collate nocase,
  display_name text not null,
  created integer not null
);
create table if not exists login_sessions (
  token text primary key,
  account_id integer not null references accounts(id) on delete cascade,
  created integer not null,
  last_used integer not null
);
-- Subjects and exams belong to Tidal. Blank keeps a read copy per account (the sample account's is made up).
-- exam_date is no longer read: a subject's next exam comes from the exams table.
create table if not exists subjects (
  id integer primary key,
  account_id integer not null references accounts(id) on delete cascade,
  code text not null,
  name text not null,
  colour text not null,
  exam_date text
);
create table if not exists exams (
  id integer primary key,
  account_id integer not null references accounts(id) on delete cascade,
  subject_id integer references subjects(id) on delete cascade,
  kind text not null check (kind in ('exam', 'coursework')),
  name text not null,
  at integer not null,
  location text not null default '',
  notes text not null default '',
  duration_min integer
);
create table if not exists sources (
  id integer primary key,
  account_id integer not null references accounts(id) on delete cascade,
  subject_id integer not null references subjects(id) on delete cascade,
  kind text not null check (kind in ('note', 'pdf', 'template')),
  title text not null,
  content text not null,
  created integer not null,
  updated integer not null
);
create table if not exists topics (
  id integer primary key,
  account_id integer not null references accounts(id) on delete cascade,
  subject_id integer not null references subjects(id) on delete cascade,
  source_id integer references sources(id) on delete set null,
  source_kind text not null,
  name text not null,
  selection text not null,
  points text not null,
  created integer not null,
  updated integer not null
);
create table if not exists sittings (
  id integer primary key,
  account_id integer not null references accounts(id) on delete cascade,
  topic_id integer not null references topics(id) on delete cascade,
  started integer not null,
  ended integer,
  target integer,
  seconds integer not null default 0
);
create table if not exists rounds (
  id integer primary key,
  sitting_id integer not null references sittings(id) on delete cascade,
  n integer not null,
  kind text not null check (kind in ('full', 'missed', 'hints')),
  mode text not null check (mode in ('typed', 'paper')),
  attempt text not null default '',
  photo text,
  results text not null,
  got real not null,
  total integer not null,
  created integer not null
);
create table if not exists cards (
  id integer primary key,
  account_id integer not null references accounts(id) on delete cascade,
  subject_id integer not null,
  front text not null,
  back text not null,
  created integer not null
);
create index if not exists topics_account on topics(account_id);
create index if not exists sittings_topic on sittings(topic_id);
create index if not exists sittings_account on sittings(account_id);
create index if not exists rounds_sitting on rounds(sitting_id);
create index if not exists exams_account on exams(account_id);
`

// Columns added since the first preview, added to an older file when it opens. Sky positions never move once given;
// a subject's slot is its place in the sky's list of regions, and its region is kept as it was given. gone: the subject
// was deleted in Tidal; it and its stars stay.
const ADDED = {
  subjects: [['slot', 'integer'], ['sky_cx', 'real'], ['sky_cy', 'real'], ['sky_r', 'real'], ['gone', 'integer not null default 0']],
  topics: [['sky_x', 'real'], ['sky_y', 'real'], ['nova_seen_at', 'integer']],
}

function upgrade(db) {
  for (const [table, columns] of Object.entries(ADDED)) {
    const have = new Set(db.prepare(`pragma table_info(${table})`).all().map(c => c.name))
    for (const [name, type] of columns) if (!have.has(name)) db.exec(`alter table ${table} add column ${name} ${type}`)
  }
}

export function openDb(dataDir) {
  mkdirSync(dataDir, { recursive: true })
  const db = new DatabaseSync(join(dataDir, 'blank.db'))
  db.exec('pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 3000;')
  db.exec(SCHEMA)
  upgrade(db)
  const cache = new Map()
  let depth = 0
  const prep = sql => {
    let s = cache.get(sql)
    if (!s) { s = db.prepare(sql); cache.set(sql, s) }
    return s
  }
  return {
    raw: db,
    all: (sql, ...p) => prep(sql).all(...p),
    get: (sql, ...p) => prep(sql).get(...p),
    run: (sql, ...p) => prep(sql).run(...p),
    // One transaction; a tx inside another joins it.
    tx(fn) {
      if (depth) return fn()
      db.exec('begin')
      depth++
      try { const r = fn(); db.exec('commit'); return r } catch (e) { db.exec('rollback'); throw e } finally { depth-- }
    },
  }
}
