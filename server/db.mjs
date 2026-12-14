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
-- Subjects and exam dates belong to Tidal. Blank keeps a read copy per account (seeded in preview).
create table if not exists subjects (
  id integer primary key,
  account_id integer not null references accounts(id) on delete cascade,
  code text not null,
  name text not null,
  colour text not null,
  exam_date text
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
create index if not exists rounds_sitting on rounds(sitting_id);
`

export function openDb(dataDir) {
  mkdirSync(dataDir, { recursive: true })
  const db = new DatabaseSync(join(dataDir, 'blank.db'))
  db.exec('pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 3000;')
  db.exec(SCHEMA)
  const cache = new Map()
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
    tx(fn) {
      db.exec('begin')
      try { const r = fn(); db.exec('commit'); return r } catch (e) { db.exec('rollback'); throw e }
    },
  }
}
