// SQLite through Node's built-in driver. One file, one connection, every statement prepared once. The file is for the
// server's user only (mode 0600): it holds each account's grant from Tidal.
import { DatabaseSync } from 'node:sqlite'
import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from 'node:fs'
import { join } from 'node:path'

// Accounts are Tidal's (tidal_id, a lowercase UUID), apart from the preview's sample accounts (sample = 1, no Tidal id)
// and the accounts of the first preview, from before Sign in with Tidal (no Tidal id, so no way in). The integer id is
// what every other table and every uploaded file's name refers to; AUTOINCREMENT means it is never given out twice.
// grant: Tidal's newest grant for the account, null once Tidal has ended it. role: Tidal's word, kept for the record
// (Blank's admin is TIDAL_ADMIN_ACCOUNT_ID). ended_reason: why Tidal ended the account's access, until it signs in again.
// deleted_at: when Tidal deleted it, once the sweep has seen it listed. See accounts.mjs.
const ACCOUNTS = `(
  id integer primary key autoincrement,
  tidal_id text unique,
  sample integer not null default 0,
  username text not null,
  display_name text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  role text not null default 'user' check (role in ('admin', 'user')),
  grant text,
  checked_at integer,
  ended_reason text,
  ended_at integer,
  deleted_at integer,
  created integer not null
)`

const SCHEMA = `
create table if not exists accounts ${ACCOUNTS};
-- One row per signed-in device. Only the SHA-256 of the session token is kept; the token is in the browser's cookie.
create table if not exists sessions (
  hash text primary key,
  account_id integer not null references accounts(id) on delete cascade,
  created integer not null,
  last_seen integer not null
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
-- A stop of Tidal's timer that failed (Tidal down or slow), owed on the account's subject (Tidal's id for it) since then.
-- Kept apart from the sittings, so one whose star is deleted is still owed. See tidal-sync.mjs.
create table if not exists owed_stops (
  account_id integer not null references accounts(id) on delete cascade,
  subject text not null,
  since integer not null,
  primary key (account_id, subject)
);
create index if not exists topics_account on topics(account_id);
create index if not exists sittings_topic on sittings(topic_id);
create index if not exists sittings_account on sittings(account_id);
create index if not exists rounds_sitting on rounds(sitting_id);
create index if not exists rounds_photo on rounds(photo) where photo is not null;
create index if not exists exams_account on exams(account_id);
create index if not exists sessions_account on sessions(account_id);
`

// Columns added since the first preview, added to an older file when it opens. Sky positions never move once given;
// a subject's slot is its place in the sky's list of regions, and its region is kept as it was given. gone: the subject
// was deleted in Tidal; it and its stars stay. tidal_id: the subject's or exam's id in Tidal, which it is matched by
// (null for the sample's made-up ones). A sitting's tidal is what Tidal said last: 'pending' until Tidal has answered,
// then 'counting' while Tidal's timer counts it or 'off' when it doesn't; at the finish 'counted' or 'off'.
// tidal_started: this sitting owns Tidal's timer (its own start started it, or may have when Tidal never answered it, or
// it took the timer over or was handed it), so the guarded stop is its to make; at most one sitting of an account per
// subject besides those whose start went unanswered, and a finished one only while that stop is under way (one that
// fails is owed in owed_stops). tidal_activity_at: when Blank last asked Tidal anything for it. See tidal-sync.mjs.
// elapsed: the page's clock, in seconds, as its last activity said; active_at: when someone was last at the sitting (its
// start, an activity or a round), so an open one can be carried on and one left for 12 hours finished; left_at: when its
// page last said it was left inside the app (Back, a link, any other page; never as it is hidden or closed), until
// someone is at it again: until then it is not in use for Tidal's timer (tidal-sync.mjs). See sittings.mjs.
// point_count: a topic's number of points, and item_count: a source's number of slides, prompts or blocks, each written
// with what it counts, so lists never parse whole contents to count them. notes_id: a note copied from Notes
// keeps that note's id there (its content's origin says the same), so a list can tell it apart and offer "Refresh from
// Notes" without parsing it; null for every source made in Blank.
// retired: 1 for a source's old content kept for the topics made from it once new content took its place (server.mjs
// replaceSource): in no list, and gone with its last topic.
const ADDED = {
  subjects: [['slot', 'integer'], ['sky_cx', 'real'], ['sky_cy', 'real'], ['sky_r', 'real'], ['gone', 'integer not null default 0'], ['tidal_id', 'text']],
  topics: [['sky_x', 'real'], ['sky_y', 'real'], ['nova_seen_at', 'integer'], ['point_count', 'integer']],
  sources: [['item_count', 'integer'], ['notes_id', 'text'], ['retired', 'integer not null default 0']],
  exams: [['tidal_id', 'text']],
  sittings: [['tidal', 'text'], ['tidal_started', 'integer not null default 0'], ['tidal_activity_at', 'integer'], ['elapsed', 'integer not null default 0'],
    ['active_at', 'integer'], ['left_at', 'integer']],
}

// Made once the columns they cover are there. One subject or exam of an account per Tidal id; null ids never clash.
// topics_subject: whether a subject still has stars is asked on every read of the sky (sky-data.mjs).
const ADDED_INDEXES = `
create unique index if not exists subjects_tidal on subjects(account_id, tidal_id);
create unique index if not exists exams_tidal on exams(account_id, tidal_id);
create index if not exists topics_subject on topics(subject_id);
`

// The first preview's accounts had a unique username and no Tidal fields. SQLite can't drop a unique constraint, so the
// table is built again in the new shape with the same ids, while foreign keys are off (so dropping the old table removes
// none of the rows that point at it) and checked before the change is kept.
function rebuildAccounts(db) {
  db.exec('pragma foreign_keys = off')
  try {
    db.exec('begin')
    try {
      db.exec(`create table accounts_new ${ACCOUNTS}`)
      db.exec('insert into accounts_new (id, username, display_name, created) select id, username, display_name, created from accounts')
      db.exec('drop table accounts')
      db.exec('alter table accounts_new rename to accounts')
      if (db.prepare('pragma foreign_key_check').all().length) throw new Error('The accounts could not be moved to the new table.')
      db.exec('commit')
    } catch (e) {
      db.exec('rollback')
      throw e
    }
  } finally {
    db.exec('pragma foreign_keys = on')
  }
}

function upgrade(db) {
  const columns = table => new Set(db.prepare(`pragma table_info(${table})`).all().map(c => c.name))
  if (!columns('accounts').has('tidal_id')) rebuildAccounts(db)
  // The first preview kept each session's token itself; those sessions are dropped (their holders sign in again).
  db.exec('drop table if exists login_sessions')
  for (const [table, added] of Object.entries(ADDED)) {
    const have = columns(table)
    for (const [name, type] of added) if (!have.has(name)) db.exec(`alter table ${table} add column ${name} ${type}`)
  }
  db.exec(ADDED_INDEXES)
  // The counts of rows from before they were kept, once: only rows without one, so opening the file again changes
  // nothing. Contents that can't be read count 0 rather than stopping the server.
  db.exec(`update topics set point_count = case when json_valid(points) then coalesce(json_array_length(points), 0) else 0 end
    where point_count is null`)
  db.exec(`update sources set item_count = case when not json_valid(content) then 0
    else coalesce(json_array_length(content, case kind when 'pdf' then '$.slides' when 'template' then '$.prompts' else '$.blocks' end), 0) end
    where item_count is null`)
  // Stops owed on the sitting row, from before owed_stops (or a stop cut short by a restart): a finished sitting that still
  // has Tidal's timer. Each becomes a stop owed on its subject since its end, and the sitting gives the timer up, so
  // opening the file again finds nothing more to move.
  db.exec(`begin;
    insert or ignore into owed_stops (account_id, subject, since)
      select x.account_id, j.tidal_id, max(x.ended) from sittings x
      join topics t on t.id = x.topic_id and t.account_id = x.account_id
      join subjects j on j.id = t.subject_id and j.account_id = t.account_id
      where x.ended is not null and x.tidal_started = 1 and j.tidal_id is not null and j.gone = 0
      group by x.account_id, j.tidal_id;
    update sittings set tidal_started = 0 where ended is not null and tidal_started = 1;
    commit;`)
}

/** Makes the database file (and the files SQLite keeps beside it) readable by this user only. */
function ownerOnly(file) {
  if (!existsSync(file)) closeSync(openSync(file, 'a', 0o600))
  for (const each of [file, `${file}-wal`, `${file}-shm`]) if (existsSync(each)) chmodSync(each, 0o600)
}

export function openDb(dataDir) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const file = join(dataDir, 'blank.db')
  ownerOnly(file)
  const db = new DatabaseSync(file)
  // What is deleted is written over, not only let go of (secure_delete), and its space can go back to the disk (shrink).
  db.exec('pragma busy_timeout = 3000; pragma secure_delete = on;')
  shrinkable(db)
  db.exec('pragma journal_mode = wal; pragma foreign_keys = on;')
  return ready(db)
}

/** A database file that keeps the space of deleted rows is written afresh once, so that `shrink` can give it back. */
function shrinkable(db) {
  const INCREMENTAL = 2
  if (db.prepare('pragma auto_vacuum').get().auto_vacuum === INCREMENTAL) return
  try { db.exec('pragma auto_vacuum = incremental; vacuum;') } catch (err) {
    console.error(`The database could not be written afresh (${err?.code ?? err?.message}); it works as it is, and the next start tries again.`)
  }
}

/** A database in memory with the same tables, gone once closed: the visitors' made-up sky (preview.mjs). */
export function openMemoryDb() {
  const db = new DatabaseSync(':memory:')
  db.exec('pragma foreign_keys = on;')
  return ready(db)
}

/** The tables made or brought up to date in `db`, and the handle the server uses: every statement prepared once. */
function ready(db) {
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
    /** Gives the space of deleted rows back to the disk, the write-ahead log's too. */
    shrink() { db.exec('pragma incremental_vacuum; pragma wal_checkpoint(truncate);') },
    // One transaction; a tx inside another joins it.
    tx(fn) {
      if (depth) return fn()
      db.exec('begin')
      depth++
      try { const r = fn(); db.exec('commit'); return r } catch (e) { db.exec('rollback'); throw e } finally { depth-- }
    },
  }
}
