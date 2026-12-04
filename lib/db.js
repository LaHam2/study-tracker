// SQLite storage (node:sqlite, WAL) with schema migrations and a daily backup (keeps 30).
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = [
  `
  CREATE TABLE files (
    semester_id TEXT NOT NULL,
    path TEXT NOT NULL,              -- absolute real path
    course_id TEXT,                  -- course whose folder contains the file
    root TEXT NOT NULL,              -- the configured folder (or script file) it was found under
    role TEXT NOT NULL,              -- script | sheets | extra
    rel TEXT NOT NULL,               -- path relative to root
    name TEXT NOT NULL,
    ext TEXT NOT NULL,
    size INTEGER NOT NULL,
    mtime REAL NOT NULL,
    kind TEXT NOT NULL,              -- automatic classification
    number INTEGER,                  -- sheet number (sheet/solution) or lecture number
    ov_course TEXT,                  -- manual corrections, survive rescans
    ov_kind TEXT,
    ov_number INTEGER,
    status TEXT NOT NULL DEFAULT 'known',  -- known | inbox | confirmed
    first_seen TEXT NOT NULL,
    missing INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (semester_id, path)
  );
  CREATE TABLE scanned_roots (semester_id TEXT NOT NULL, root TEXT NOT NULL, first_scan TEXT NOT NULL,
    PRIMARY KEY (semester_id, root));
  CREATE TABLE page_cache (path TEXT PRIMARY KEY, mtime REAL NOT NULL, size INTEGER NOT NULL,
    pages INTEGER, encrypted INTEGER NOT NULL DEFAULT 0, error TEXT);
  CREATE TABLE course_progress (course_id TEXT PRIMARY KEY, my_page INTEGER NOT NULL DEFAULT 0,
    frontier INTEGER, updated TEXT);
  CREATE TABLE sheet_status (course_id TEXT NOT NULL, number INTEGER NOT NULL, done_at TEXT,
    PRIMARY KEY (course_id, number));
  CREATE TABLE tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    semester_id TEXT NOT NULL,
    course_id TEXT,
    date TEXT,                       -- planned day (YYYY-MM-DD) or NULL = not planned yet
    title TEXT NOT NULL,
    kind TEXT NOT NULL,              -- sheet | reading | lectures | custom | routine | problem
    ref TEXT,                        -- e.g. sheet number, page range
    minutes INTEGER NOT NULL DEFAULT 60,
    done_at TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    custom INTEGER NOT NULL DEFAULT 0,
    created TEXT NOT NULL
  );
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
  `,
  // Milestone 2 + 4: study timer, sessions, plan details, daily progress snapshots.
  `
  CREATE TABLE timer (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    semester_id TEXT NOT NULL,
    course_id TEXT,
    activity TEXT NOT NULL,          -- reading | lecture | sheet | revision | project
    task_id INTEGER,
    sheet_number INTEGER,
    start_page INTEGER,
    started_at INTEGER NOT NULL,     -- epoch ms
    run_started_at INTEGER,          -- epoch ms, NULL while paused
    accum_ms INTEGER NOT NULL DEFAULT 0,
    pause_started_at INTEGER,        -- epoch ms, NULL while running
    break_ms INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    semester_id TEXT NOT NULL,
    course_id TEXT,
    activity TEXT NOT NULL,
    task_id INTEGER,
    date TEXT NOT NULL,              -- local day the session started
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    minutes REAL NOT NULL,
    break_minutes REAL NOT NULL DEFAULT 0,
    page_from INTEGER,
    page_to INTEGER,
    sheet_number INTEGER,
    sheet_done INTEGER NOT NULL DEFAULT 0,
    focus INTEGER,
    note TEXT,
    manual INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX sessions_by_date ON sessions (semester_id, date);
  ALTER TABLE tasks ADD COLUMN due TEXT;
  ALTER TABLE tasks ADD COLUMN page_from INTEGER;
  ALTER TABLE tasks ADD COLUMN page_to INTEGER;
  ALTER TABLE tasks ADD COLUMN sort INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX tasks_by_date ON tasks (semester_id, date);
  CREATE TABLE snapshots (
    semester_id TEXT NOT NULL,
    date TEXT NOT NULL,
    course_id TEXT NOT NULL,         -- '*' = whole semester
    hours_left REAL NOT NULL,
    PRIMARY KEY (semester_id, date, course_id)
  );
  `,
  // Milestone 3: built-in reader remembers the page and zoom of every PDF.
  `
  CREATE TABLE reader_state (path TEXT PRIMARY KEY, page INTEGER NOT NULL DEFAULT 1, zoom TEXT, updated TEXT);
  `,
  // ChatGPT conversations (stored only here; OpenAI is asked not to store them).
  `
  CREATE TABLE chat_conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    semester_id TEXT,
    course_id TEXT,
    title TEXT NOT NULL,
    created TEXT NOT NULL,
    updated TEXT NOT NULL
  );
  CREATE TABLE chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL,               -- user | assistant
    content TEXT NOT NULL,
    context TEXT,                     -- JSON: course excerpt attached to a user message
    model TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cost_usd REAL,
    created TEXT NOT NULL
  );
  CREATE INDEX chat_messages_by_conv ON chat_messages (conversation_id, id);
  `,
  // Each conversation can use its own model (NULL = the default model from Settings).
  `
  ALTER TABLE chat_conversations ADD COLUMN model TEXT;
  `,
  // Credits over the whole degree (not tied to a semester).
  `
  CREATE TABLE credit_entries (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    code TEXT NOT NULL DEFAULT '',
    credits REAL NOT NULL,
    category TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'planned',
    grade REAL,
    semester TEXT NOT NULL DEFAULT '',
    area TEXT NOT NULL DEFAULT '',
    in_area INTEGER NOT NULL DEFAULT 0,
    course_id TEXT,
    note TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL,
    updated TEXT NOT NULL
  );
  `,
];

export function openDb(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  const v = db.prepare('PRAGMA user_version').get().user_version;
  for (let i = v; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return db;
}

export function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Writes data/backups/tracker-YYYY-MM-DD.db once per day and keeps the newest `keep`. */
export function dailyBackup(db, dir, keep = 30) {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `tracker-${localDate()}.db`);
  if (!fs.existsSync(target)) {
    db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
  }
  const all = fs.readdirSync(dir).filter((f) => /^tracker-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  for (const f of all.slice(0, Math.max(0, all.length - keep))) fs.rmSync(path.join(dir, f));
  return target;
}
