// Scans the folders configured for the active semester's courses, keeps the `files` table in sync,
// puts newly appearing files in the inbox, and watches folders for changes (+ full rescan every 60 s).
import fs from 'node:fs';
import path from 'node:path';
import { classify, extOf, isIgnored } from './classifier.js';
import { activeSemester } from './config.js';
import { localDate } from './db.js';

const ROLE_PRIORITY = { script: 0, sheets: 1, extra: 2 };
const MAX_FILES_PER_ROOT = 20000;

export class Scanner {
  constructor({ db, getConfig, pageCounter, onChange }) {
    this.db = db;
    this.getConfig = getConfig;
    this.pageCounter = pageCounter;
    this.onChange = onChange || (() => {});
    this.watchers = [];
    this.timer = null;
    this.debounce = null;
    this.scanning = null;
    this.again = false;
    this.lastScan = null;
    this.problems = []; // [{courseId, root, message}]
  }

  start() {
    this.rewatch();
    this.timer = setInterval(() => this.scan(), 60000);
    return this.scan();
  }

  stop() {
    clearInterval(this.timer);
    for (const w of this.watchers) w.close();
    this.watchers = [];
  }

  /** Recreate folder watchers after the configuration changed. */
  rewatch() {
    for (const w of this.watchers) w.close();
    this.watchers = [];
    const sem = activeSemester(this.getConfig());
    if (!sem) return;
    const dirs = new Set();
    for (const c of sem.courses) {
      if (c.sheetsFolder) dirs.add(c.sheetsFolder);
      for (const f of c.extraFolders) dirs.add(f);
      if (c.scriptPath) dirs.add(path.dirname(c.scriptPath));
    }
    for (const d of dirs) {
      try {
        const recursive = [...sem.courses].some((c) => c.sheetsFolder === d || c.extraFolders.includes(d));
        const w = fs.watch(d, { recursive }, () => this.soon());
        w.on('error', () => {});
        this.watchers.push(w);
      } catch {
        /* folder missing: reported by scan() */
      }
    }
  }

  soon() {
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => this.scan(), 800);
  }

  /** Runs a scan; concurrent calls are coalesced. */
  scan() {
    if (this.scanning) {
      this.again = true;
      return this.scanning;
    }
    this.scanning = (async () => {
      try {
        do {
          this.again = false;
          await this.scanOnce();
        } while (this.again);
      } finally {
        this.scanning = null;
      }
    })();
    return this.scanning;
  }

  async scanOnce() {
    const config = this.getConfig();
    const sem = activeSemester(config);
    this.problems = [];
    if (!sem) return;
    const now = new Date().toISOString();

    // 1. Collect files from every configured location (first owner wins: script > sheets > extra).
    const roots = [];
    for (const c of sem.courses) {
      if (c.scriptPath) roots.push({ root: c.scriptPath, role: 'script', courseId: c.id, isFile: true });
      if (c.sheetsFolder) roots.push({ root: c.sheetsFolder, role: 'sheets', courseId: c.id, isFile: false });
      for (const f of c.extraFolders) roots.push({ root: f, role: 'extra', courseId: c.id, isFile: false });
    }
    roots.sort((a, b) => ROLE_PRIORITY[a.role] - ROLE_PRIORITY[b.role]);

    const found = new Map();
    const scannedRootsOk = [];
    for (const r of roots) {
      let realRoot;
      try {
        realRoot = await fs.promises.realpath(r.root);
      } catch {
        this.problems.push({ courseId: r.courseId, root: r.root, message: r.isFile ? 'Fichier introuvable' : 'Dossier introuvable' });
        continue;
      }
      const files = r.isFile ? await statOne(realRoot) : await walk(realRoot, config.ignore);
      if (r.isFile && !files.length) {
        this.problems.push({ courseId: r.courseId, root: r.root, message: 'Fichier introuvable' });
        continue;
      }
      scannedRootsOk.push(r.root);
      for (const f of files) {
        if (found.has(f.path)) continue;
        found.set(f.path, { ...f, root: r.root, role: r.role, courseId: r.courseId,
          rel: r.isFile ? path.basename(f.path) : path.relative(realRoot, f.path).split(path.sep).join('/') });
      }
    }

    // 2. Upsert into the database.
    const db = this.db;
    const known = new Map(db.prepare('SELECT path, status, missing FROM files WHERE semester_id = ?').all(sem.id)
      .map((r) => [r.path, r]));
    const scannedBefore = new Set(db.prepare('SELECT root FROM scanned_roots WHERE semester_id = ?').all(sem.id).map((r) => r.root));
    const insert = db.prepare(`INSERT INTO files (semester_id, path, course_id, root, role, rel, name, ext, size, mtime, kind, number, status, first_seen, missing)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`);
    const update = db.prepare(`UPDATE files SET course_id = ?, root = ?, role = ?, rel = ?, name = ?, ext = ?, size = ?, mtime = ?,
      kind = ?, number = ?, missing = 0 WHERE semester_id = ? AND path = ?`);
    const markMissing = db.prepare('UPDATE files SET missing = 1 WHERE semester_id = ? AND path = ?');
    const markRoot = db.prepare('INSERT OR IGNORE INTO scanned_roots (semester_id, root, first_scan) VALUES (?, ?, ?)');

    let changes = 0;
    db.exec('BEGIN');
    try {
      for (const f of found.values()) {
        const { kind, number } = classify({ name: f.name, rel: f.rel, role: f.role });
        const prev = known.get(f.path);
        if (!prev) {
          const status = scannedBefore.has(f.root) ? 'inbox' : 'known';
          insert.run(sem.id, f.path, f.courseId, f.root, f.role, f.rel, f.name, f.ext, f.size, f.mtime, kind, number, status, now);
          changes++;
        } else {
          update.run(f.courseId, f.root, f.role, f.rel, f.name, f.ext, f.size, f.mtime, kind, number, sem.id, f.path);
          if (prev.missing) changes++;
        }
      }
      for (const [p, row] of known) {
        if (!found.has(p) && !row.missing) {
          markMissing.run(sem.id, p);
          changes++;
        }
      }
      for (const root of scannedRootsOk) markRoot.run(sem.id, root, now);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }

    // 3. Page counts for PDFs, in the background.
    for (const f of found.values()) if (f.ext === '.pdf') this.pageCounter.enqueue(f.path, f.mtime, f.size);

    this.lastScan = { at: now, files: found.size, date: localDate() };
    if (changes) this.onChange();
  }
}

async function statOne(p) {
  try {
    const st = await fs.promises.stat(p);
    if (!st.isFile()) return [];
    const name = path.basename(p);
    return [{ path: p, name, ext: extOf(name), size: st.size, mtime: Math.round(st.mtimeMs) }];
  } catch {
    return [];
  }
}

/** Recursive listing; never follows symlinks (so nothing outside the folder is reached). */
export async function walk(root, ignore) {
  const out = [];
  const stack = [root];
  while (stack.length && out.length < MAX_FILES_PER_ROOT) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const isDir = e.isDirectory();
      if (isIgnored(e.name, isDir, ignore)) continue;
      const p = path.join(dir, e.name);
      if (isDir) {
        stack.push(p);
      } else if (e.isFile()) {
        try {
          const st = await fs.promises.stat(p);
          out.push({ path: p, name: e.name, ext: extOf(e.name), size: st.size, mtime: Math.round(st.mtimeMs) });
        } catch {
          /* vanished */
        }
      }
    }
  }
  return out;
}
