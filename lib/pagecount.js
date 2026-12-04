// Background page counting, cached by path + mtime + size. Uses `pdfinfo` when installed, else pdf.js in a worker.
import { Worker } from 'node:worker_threads';
import { execFile } from 'node:child_process';
import fs from 'node:fs';

const PDFINFO_CANDIDATES = ['/opt/homebrew/bin/pdfinfo', '/usr/local/bin/pdfinfo', '/usr/bin/pdfinfo', '/opt/anaconda3/bin/pdfinfo'];

export class PageCounter {
  constructor(db, { onUpdate } = {}) {
    this.db = db;
    this.onUpdate = onUpdate || (() => {});
    this.queue = [];
    this.queued = new Set();
    this.running = false;
    this.worker = null;
    this.pending = new Map();
    this.nextId = 1;
    this.pdfinfo = PDFINFO_CANDIDATES.find((p) => fs.existsSync(p)) || null;
    this.get = db.prepare('SELECT * FROM page_cache WHERE path = ?');
    this.put = db.prepare(`INSERT INTO page_cache (path, mtime, size, pages, encrypted, error) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(path) DO UPDATE SET mtime = excluded.mtime, size = excluded.size, pages = excluded.pages,
      encrypted = excluded.encrypted, error = excluded.error`);
  }

  /** Cached page count if still valid for this mtime/size, else undefined. */
  cached(path, mtime, size) {
    const row = this.get.get(path);
    return row && row.mtime === mtime && row.size === size ? row : undefined;
  }

  enqueue(path, mtime, size) {
    if (this.cached(path, mtime, size) || this.queued.has(path)) return;
    this.queued.add(path);
    this.queue.push({ path, mtime, size });
    this.pump();
  }

  async pump() {
    if (this.running) return;
    this.running = true;
    let changed = 0;
    while (this.queue.length) {
      const job = this.queue.shift();
      this.queued.delete(job.path);
      const r = await this.count(job.path);
      this.put.run(job.path, job.mtime, job.size, r.pages, r.encrypted ? 1 : 0, r.error);
      changed++;
      if (changed % 10 === 0) this.onUpdate();
    }
    this.running = false;
    if (changed) this.onUpdate();
    this.stopWorker();
  }

  async count(path) {
    if (this.pdfinfo) {
      const r = await new Promise((resolve) => {
        execFile(this.pdfinfo, [path], { timeout: 15000 }, (err, stdout, stderr) => {
          const out = String(stdout || '');
          const m = out.match(/^Pages:\s+(\d+)/m);
          if (m) return resolve({ pages: Number(m[1]), encrypted: /^Encrypted:\s+yes/m.test(out), error: null });
          if (/Incorrect password/i.test(String(stderr))) return resolve({ pages: null, encrypted: true, error: null });
          resolve(null);
        });
      });
      if (r) return r;
    }
    return this.countWithPdfjs(path);
  }

  countWithPdfjs(path) {
    if (!this.worker) {
      this.worker = new Worker(new URL('./pagecount-worker.js', import.meta.url));
      this.worker.on('message', (m) => {
        this.pending.get(m.id)?.(m);
        this.pending.delete(m.id);
      });
      this.worker.on('error', (e) => {
        for (const resolve of this.pending.values()) resolve({ pages: null, encrypted: false, error: String(e) });
        this.pending.clear();
        this.worker = null;
      });
    }
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ pages: null, encrypted: false, error: 'timeout' });
      }, 60000);
      this.pending.set(id, (m) => {
        clearTimeout(timer);
        resolve(m);
      });
      this.worker.postMessage({ id, path });
    });
  }

  stopWorker() {
    if (this.worker && this.pending.size === 0) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
