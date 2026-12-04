// Study tracker server: node:http on 127.0.0.1 only, JSON API + static frontend. No framework.
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigStore, activeSemester, findCourse } from './lib/config.js';
import { openDb, dailyBackup, localDate } from './lib/db.js';
import { PageCounter } from './lib/pagecount.js';
import { Scanner } from './lib/scanner.js';
import { configuredRoots, resolveSafe } from './lib/paths.js';
import { openPath, pick } from './lib/osopen.js';
import { KINDS, KIND_LABELS_FR, pairSheets } from './lib/classifier.js';
import { createStudy } from './lib/study.js';
import { AccessVerifier } from './lib/access.js';
import { KeyStore } from './lib/openai.js';
import { createChat } from './lib/chat.js';
import { AppLock, LOCKED_PAGE } from './lib/applock.js';
import * as credits from './lib/credits.js';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
// TRACKER_HOME lets tests run with a separate config + database.
const HOME_DIR = process.env.TRACKER_HOME ? path.resolve(process.env.TRACKER_HOME) : APP_DIR;
const DATA_DIR = path.join(HOME_DIR, 'data');
const PUBLIC_DIR = path.join(APP_DIR, 'public');
const VENDOR = {
  preact: path.join(APP_DIR, 'node_modules', 'preact'),
  htm: path.join(APP_DIR, 'node_modules', 'htm'),
  pdfjs: path.join(APP_DIR, 'node_modules', 'pdfjs-dist'),
  katex: path.join(APP_DIR, 'node_modules', 'katex'),
};

const store = new ConfigStore(path.join(HOME_DIR, 'config.json'));
const db = openDb(path.join(DATA_DIR, 'tracker.db'));
const PORT = Number(process.env.TRACKER_PORT) || store.config.port;

// ---------- live updates (server-sent events) ----------
const clients = new Set();
let notifyTimer = null;
function notify() {
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => {
    for (const res of clients) res.write('event: change\ndata: {}\n\n');
  }, 150);
}

const pageCounter = new PageCounter(db, { onUpdate: notify });
const scanner = new Scanner({ db, getConfig: () => store.config, pageCounter, onChange: notify });

// ---------- helpers ----------
class HttpError extends Error {
  constructor(status, msg) {
    super(msg);
    this.status = status;
  }
}

function send(res, status, body, headers = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    'content-type': typeof body === 'object' && !Buffer.isBuffer(body) ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(data);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 2_000_000) throw new HttpError(413, 'body too large');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid JSON');
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.map': 'application/json', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.ftl': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff',
};

function serveStatic(res, baseDir, rel, extraHeaders = {}) {
  const target = path.normalize(path.join(baseDir, rel));
  if (!target.startsWith(baseDir + path.sep) || rel.includes('\0')) return send(res, 404, 'not found');
  fs.stat(target, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'not found');
    res.writeHead(200, { 'content-type': MIME[path.extname(target)] || 'application/octet-stream', 'cache-control': 'no-cache', ...extraHeaders });
    fs.createReadStream(target).pipe(res);
  });
}

/** Version of the interface = hash of the modification times of every app file. */
function appVersion() {
  const stamps = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else stamps.push(`${p}:${fs.statSync(p).mtimeMs}`);
    }
  };
  walk(PUBLIC_DIR);
  stamps.push(`reading:${fs.statSync(path.join(APP_DIR, 'lib', 'reading.js')).mtimeMs}`);
  return crypto.createHash('sha1').update(stamps.sort().join('|')).digest('hex').slice(0, 10);
}

function serveIndex(res) {
  const v = appVersion();
  const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8')
    .replace('href="/style.css"', `href="/v/${v}/style.css"`)
    .replace('src="/app.js"', `src="/v/${v}/app.js"`);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(html);
}

// ---------- data assembly ----------
const study = createStudy({ db, store });
const { effectiveFiles } = study;

function dashboard() {
  const config = store.config;
  const sem = activeSemester(config);
  if (!sem) return { semester: null };
  const courses = study.courseStates(sem).map(({ course, summary, files, measuredPagesPerHour }) => ({
    course, summary, measuredPagesPerHour, fileCount: files.length,
    problems: scanner.problems.filter((p) => p.courseId === course.id),
  }));
  const inboxCount = db.prepare("SELECT COUNT(*) n FROM files WHERE semester_id = ? AND status = 'inbox' AND missing = 0").get(sem.id).n;
  const tasks = db.prepare('SELECT * FROM tasks WHERE semester_id = ? AND done_at IS NULL AND date IS NULL ORDER BY id').all(sem.id);
  return {
    semester: { id: sem.id, name: sem.name, startDate: sem.startDate, endDate: sem.endDate, targetDate: sem.targetDate,
      hoursPerDay: sem.hoursPerDay, weeklyDaysOff: sem.weeklyDaysOff, daysOff: sem.daysOff },
    today: localDate(),
    courses,
    inboxCount,
    openTasks: tasks,
    plan: study.planInfo(sem.id),
    scan: scanner.lastScan,
    countingPages: pageCounter.queue.length + (pageCounter.running ? 1 : 0),
  };
}

function courseOfActive(courseId) {
  const sem = activeSemester(store.config);
  const course = sem?.courses.find((c) => c.id === courseId);
  if (!course) throw new HttpError(404, 'unknown course');
  return { sem, course };
}

// ---------- API ----------
const routes = [];
const route = (method, pattern, handler) => routes.push({ method, pattern, handler });

route('GET', /^\/api\/ping$/, () => ({ ok: true, app: 'study-tracker' }));

route('GET', /^\/api\/meta$/, (req) => ({
  kinds: KINDS, kindLabels: KIND_LABELS_FR, platform: process.platform, pdfinfo: Boolean(pageCounter.pdfinfo),
  home: process.env.HOME || process.env.USERPROFILE || '',
  remote: Boolean(req.remote), // true when opened through dash.<domain>: Finder/open actions are unavailable
  user: req.accessUser || null,
}));

route('GET', /^\/api\/config$/, () => store.config);

route('PUT', /^\/api\/config$/, async (req) => {
  const body = await readJson(req);
  // Remote-access settings are only editable by hand in config.json, never through the API.
  const config = store.save({ ...body, remote: store.config.remote });
  scanner.rewatch();
  scanner.scan().then(notify, (e) => console.error('scan failed', e));
  notify();
  return config;
});

route('GET', /^\/api\/dashboard$/, () => dashboard());

route('GET', /^\/api\/files$/, () => {
  const sem = activeSemester(store.config);
  if (!sem) return { files: [], courses: [] };
  const files = effectiveFiles(sem.id);
  const dup = new Set();
  for (const c of sem.courses) {
    for (const p of pairSheets(files.filter((f) => f.courseId === c.id))) {
      if (p.duplicate) for (const x of [...p.sheets, ...p.solutions]) dup.add(x);
    }
  }
  return { files: files.map((f) => ({ ...f, duplicate: dup.has(f.path) })), courses: sem.courses.map((c) => ({ id: c.id, name: c.name, short: c.short, color: c.color })) };
});

route('POST', /^\/api\/files\/override$/, async (req) => {
  const b = await readJson(req);
  const sem = activeSemester(store.config);
  if (!sem) throw new HttpError(400, 'no active semester');
  const row = db.prepare('SELECT path FROM files WHERE semester_id = ? AND path = ?').get(sem.id, b.path);
  if (!row) throw new HttpError(404, 'unknown file');
  const course = b.courseId == null ? null : String(b.courseId);
  if (course && !sem.courses.some((c) => c.id === course)) throw new HttpError(400, 'unknown course');
  const kind = b.kind == null ? null : String(b.kind);
  if (kind && !KINDS[kind]) throw new HttpError(400, 'unknown kind');
  const number = b.number == null || b.number === '' ? null : Math.round(Number(b.number));
  if (number !== null && !(number >= 0 && number < 1000)) throw new HttpError(400, 'bad number');
  db.prepare('UPDATE files SET ov_course = ?, ov_kind = ?, ov_number = ? WHERE semester_id = ? AND path = ?')
    .run(course, kind, number, sem.id, b.path);
  notify();
  return { ok: true };
});

route('GET', /^\/api\/inbox$/, () => {
  const sem = activeSemester(store.config);
  if (!sem) return { files: [] };
  return { files: effectiveFiles(sem.id).filter((f) => f.status === 'inbox') };
});

route('POST', /^\/api\/inbox\/(confirm|dismiss)$/, async (req, m) => {
  const b = await readJson(req);
  const sem = activeSemester(store.config);
  if (!sem) throw new HttpError(400, 'no active semester');
  const paths = Array.isArray(b.paths) ? b.paths.map(String) : [];
  const files = new Map(effectiveFiles(sem.id).map((f) => [f.path, f]));
  const created = [];
  db.exec('BEGIN');
  try {
    for (const p of paths) {
      const f = files.get(p);
      if (!f || f.status !== 'inbox') continue;
      if (m[1] === 'dismiss') {
        db.prepare("UPDATE files SET status = 'confirmed', ov_kind = 'ignored' WHERE semester_id = ? AND path = ?").run(sem.id, p);
        continue;
      }
      db.prepare("UPDATE files SET status = 'confirmed' WHERE semester_id = ? AND path = ?").run(sem.id, p);
      const course = sem.courses.find((c) => c.id === f.courseId);
      if (course && f.kind === 'sheet' && f.number != null) {
        if (study.createSheetTask(sem, course, f.number)) created.push(`${course.short} — série ${f.number}`);
      }
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  if (created.length && study.planInfo(sem.id)) study.rebuildPlan(sem);
  notify();
  return { ok: true, tasksCreated: created };
});

route('POST', /^\/api\/courses\/([\w-]+)\/progress$/, async (req, m) => {
  const { course } = courseOfActive(m[1]);
  const b = await readJson(req);
  const num = (v) => (v === undefined ? undefined : v === null ? null : Number(v));
  const myPage = num(b.myPage);
  const frontier = num(b.frontier);
  if (Number.isNaN(myPage) || Number.isNaN(frontier)) throw new HttpError(400, 'bad page');
  study.setProgress(course.id, { myPage: myPage === null ? 0 : myPage, frontier });
  notify();
  return { ok: true };
});

route('POST', /^\/api\/courses\/([\w-]+)\/sheets$/, async (req, m) => {
  const { course } = courseOfActive(m[1]);
  const b = await readJson(req);
  const n = Math.round(Number(b.number));
  if (!(n >= 0 && n < 1000)) throw new HttpError(400, 'bad number');
  study.setSheetDone(course.id, n, Boolean(b.done));
  notify();
  return { ok: true };
});

// ---------- tasks, plan, timer, time, forecast ----------
const changed = (fn) => async (req, m) => {
  const out = await fn(req, m);
  notify();
  return out ?? { ok: true };
};

route('POST', /^\/api\/tasks\/(\d+)\/done$/, changed(async (req, m) => study.setTaskDone(Number(m[1]), Boolean((await readJson(req)).done))));
route('POST', /^\/api\/tasks\/(\d+)\/move$/, changed(async (req, m) => ({ date: study.moveTask(Number(m[1]), String((await readJson(req)).date || 'next')) })));
route('POST', /^\/api\/tasks\/(\d+)\/delete$/, changed(async (req, m) => study.deleteTask(Number(m[1]))));
route('POST', /^\/api\/tasks$/, changed(async (req) => ({ id: study.addTask(await readJson(req)) })));

route('GET', /^\/api\/today$/, () => study.todayView());
route('GET', /^\/api\/plan$/, (req, m, res, url) => study.planView(url.searchParams.get('week')));
route('POST', /^\/api\/plan\/rebuild$/, changed(() => study.rebuildPlan()));
route('POST', /^\/api\/plan\/delete$/, changed(() => study.deletePlan()));

route('GET', /^\/api\/timer$/, () => study.timerView());
route('POST', /^\/api\/timer\/start$/, changed(async (req) => study.timerStart(await readJson(req))));
route('POST', /^\/api\/timer\/pause$/, changed(() => study.timerPause()));
route('POST', /^\/api\/timer\/resume$/, changed(() => study.timerResume()));
route('POST', /^\/api\/timer\/stop$/, changed(async (req) => study.timerStop(await readJson(req))));
route('POST', /^\/api\/timer\/discard$/, changed(() => study.timerDiscard()));

route('GET', /^\/api\/time$/, () => study.timeView());
route('POST', /^\/api\/sessions$/, changed(async (req) => study.addManualSession(await readJson(req))));
route('POST', /^\/api\/sessions\/(\d+)\/delete$/, changed(async (req, m) => study.deleteSession(Number(m[1]))));

route('GET', /^\/api\/forecast$/, () => study.forecastView());

// ---------- credits (whole degree) ----------
const CREDIT_COLS = 'id, title, code, credits, category, status, grade, semester, area, in_area AS inArea, course_id AS courseId, note';
function creditSettings() {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'credits.settings'").get();
  try { return credits.normalizeSettings(row ? JSON.parse(row.value) : {}); } catch { return credits.normalizeSettings({}); }
}
function creditEntries() {
  return db.prepare(`SELECT ${CREDIT_COLS} FROM credit_entries ORDER BY created`).all().map((e) => ({ ...e, inArea: Boolean(e.inArea) }));
}
function creditsView() {
  const settings = creditSettings();
  const entries = creditEntries();
  const linked = new Set(entries.map((e) => e.courseId).filter(Boolean));
  // Tracker courses (all semesters) not yet counted: offered as one-click additions.
  const suggestions = [];
  for (const s of store.config.semesters) for (const c of s.courses) {
    if (!linked.has(c.id) && c.name) suggestions.push({ courseId: c.id, title: c.name, semester: s.name || '' });
  }
  return {
    settings, entries, suggestions,
    semesters: store.config.semesters.map((s) => s.name).filter(Boolean),
    categories: credits.CATEGORIES, areas: credits.APPLICATION_AREAS, programmes: Object.values(credits.PROGRAMMES),
    statuses: credits.STATUSES, sources: credits.SOURCES,
    summary: credits.evaluate(entries, settings),
  };
}
route('GET', /^\/api\/credits$/, () => creditsView());
route('POST', /^\/api\/credits\/settings$/, changed(async (req) => {
  const s = credits.normalizeSettings(await readJson(req));
  db.prepare("INSERT INTO meta (key, value) VALUES ('credits.settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(s));
  return { ok: true };
}));
route('POST', /^\/api\/credits\/entries$/, changed(async (req) => {
  let e;
  try { e = credits.normalizeEntry(await readJson(req)); } catch (err) { throw new HttpError(400, err.message); }
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO credit_entries (id, title, code, credits, category, status, grade, semester, area, in_area, course_id, note, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET title = excluded.title, code = excluded.code, credits = excluded.credits, category = excluded.category,
      status = excluded.status, grade = excluded.grade, semester = excluded.semester, area = excluded.area, in_area = excluded.in_area,
      course_id = excluded.course_id, note = excluded.note, updated = excluded.updated`)
    .run(e.id, e.title, e.code, e.credits, e.category, e.status, e.grade, e.semester, e.area, e.inArea ? 1 : 0, e.courseId, e.note, now, now);
  return { ok: true, id: e.id };
}));
route('POST', /^\/api\/credits\/entries\/([\w-]+)\/delete$/, changed(async (req, m) => {
  const r = db.prepare('DELETE FROM credit_entries WHERE id = ?').run(m[1]);
  return { ok: true, deleted: Number(r.changes) };
}));

// ---------- ChatGPT ----------
const keyStore = new KeyStore(DATA_DIR);
const chat = createChat({ db, store, keyStore });

route('GET', /^\/api\/chat\/status$/, () => chat.status());
route('POST', /^\/api\/chat\/key$/, async (req) => {
  const b = await readJson(req);
  if (b.key === null) keyStore.clear();
  else keyStore.set(b.key);
  return chat.status();
});
route('GET', /^\/api\/chat\/models$/, async () => ({ models: await chat.models() }));
route('GET', /^\/api\/chat\/conversations$/, () => ({ conversations: chat.listConversations() }));
route('POST', /^\/api\/chat\/conversations$/, async (req) => chat.createConversation(await readJson(req)));
route('GET', /^\/api\/chat\/conversations\/(\d+)$/, (req, m) => chat.getConversation(Number(m[1])));
route('POST', /^\/api\/chat\/conversations\/(\d+)\/rename$/, async (req, m) => {
  chat.renameConversation(Number(m[1]), (await readJson(req)).title);
  return { ok: true };
});
route('POST', /^\/api\/chat\/conversations\/(\d+)\/model$/, async (req, m) => {
  chat.setConversationModel(Number(m[1]), (await readJson(req)).model);
  return chat.getConversation(Number(m[1]));
});
route('POST', /^\/api\/chat\/conversations\/(\d+)\/delete$/, (req, m) => {
  chat.deleteConversation(Number(m[1]));
  return { ok: true };
});
// Streams the reply as server-sent events in the POST response: user, delta…, done | error.
route('POST', /^\/api\/chat\/conversations\/(\d+)\/send$/, async (req, m, res) => {
  const b = await readJson(req);
  const ctrl = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) ctrl.abort();
  });
  let started = false;
  const emit = (event, data) => {
    if (!started) {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      started = true;
    }
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  try {
    await chat.send(Number(m[1]), b, { emit, signal: ctrl.signal });
  } catch (e) {
    if (!started) throw e;
    emit('error', { message: e.message });
  }
  res.end();
  return undefined;
});

// ---------- built-in PDF reader ----------
async function safePdf(p) {
  const real = await resolveSafe(p, configuredRoots(store.config));
  if (!real.toLowerCase().endsWith('.pdf')) throw new HttpError(400, 'not a PDF');
  return real;
}

// Streams a course PDF (read-only) with HTTP range support so big files open fast.
route('GET', /^\/api\/pdf$/, async (req, m, res, url) => {
  const real = await safePdf(url.searchParams.get('path'));
  const st = await fs.promises.stat(real);
  const headers = { 'content-type': 'application/pdf', 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=0, must-revalidate',
    'last-modified': st.mtime.toUTCString(), 'x-content-type-options': 'nosniff' };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
    start = Math.max(0, start);
    end = Math.min(st.size - 1, end);
    if (start > end) {
      res.writeHead(416, { 'content-range': `bytes */${st.size}` });
      return void res.end();
    }
    res.writeHead(206, { ...headers, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${st.size}` });
    fs.createReadStream(real, { start, end }).pipe(res);
    return undefined;
  }
  res.writeHead(200, { ...headers, 'content-length': st.size });
  if (req.method === 'HEAD') return void res.end();
  fs.createReadStream(real).pipe(res);
  return undefined;
});

route('GET', /^\/api\/reader\/info$/, async (req, m, res, url) => study.readerInfo(await safePdf(url.searchParams.get('path'))));
route('POST', /^\/api\/reader\/state$/, async (req) => {
  const b = await readJson(req);
  study.saveReaderState(await safePdf(b.path), b);
  return { ok: true };
});

route('POST', /^\/api\/open$/, async (req) => {
  if (req.remote) throw new HttpError(403, 'only available on the Mac itself');
  const b = await readJson(req);
  const real = await resolveSafe(b.path, configuredRoots(store.config));
  await openPath(real, { reveal: Boolean(b.reveal) });
  return { ok: true };
});

route('POST', /^\/api\/pick$/, async (req) => {
  if (req.remote) throw new HttpError(403, 'only available on the Mac itself');
  const b = await readJson(req);
  const kind = b.kind === 'pdf' ? 'pdf' : 'folder';
  const start = typeof b.start === 'string' && path.isAbsolute(b.start) && !b.start.includes('\0') ? b.start : null;
  const startDir = start && fs.existsSync(start) ? (fs.statSync(start).isDirectory() ? start : path.dirname(start)) : null;
  const picked = await pick(kind, { prompt: String(b.prompt || (kind === 'pdf' ? 'Choisis le PDF' : 'Choisis le dossier')).slice(0, 200), start: startDir });
  return { path: picked };
});

route('POST', /^\/api\/rescan$/, async () => {
  await scanner.scan();
  notify();
  return { ok: true, scan: scanner.lastScan };
});

route('GET', /^\/api\/events$/, (req, _m, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  res.write('retry: 3000\n\n');
  res.appSession = req.appSession || null;
  clients.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(ping);
    clients.delete(res);
  });
  return undefined;
});

// ---------- request handling ----------
const LOCAL_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const LOCAL_ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);

let verifier = null;
let verifierKey = '';
function getVerifier() {
  const r = store.config.remote;
  if (!r.host || !r.teamDomain || !r.aud) return null;
  const key = `${r.teamDomain}|${r.aud}`;
  if (key !== verifierKey) {
    verifier = new AccessVerifier({ teamDomain: r.teamDomain, aud: r.aud });
    verifierKey = key;
  }
  return verifier;
}

/**
 * Decides whether a request may proceed. Local requests (browser on this Mac) pass as before.
 * Requests that came through Cloudflare (tunnel) must carry a valid Cloudflare Access token. Fails closed.
 */
async function authorize(req) {
  const host = String(req.headers.host || '').toLowerCase();
  const viaCloudflare = Boolean(req.headers['cf-ray'] || req.headers['cf-connecting-ip'] || req.headers['cf-access-jwt-assertion']);
  if (!viaCloudflare && LOCAL_HOSTS.has(host)) {
    const origin = req.headers.origin;
    if (origin && !LOCAL_ORIGINS.has(origin)) return 'forbidden origin';
    return null;
  }
  const remote = store.config.remote;
  const v = getVerifier();
  if (!v || host !== remote.host) return 'forbidden host';
  const origin = req.headers.origin;
  if (origin && origin !== `https://${remote.host}`) return 'forbidden origin';
  try {
    const payload = await v.verify(req.headers['cf-access-jwt-assertion']);
    req.remote = true;
    req.accessUser = typeof payload.email === 'string' ? payload.email : null;
    return null;
  } catch (e) {
    console.warn(`Access refusé (${e.message}) pour ${req.method} ${req.url}`);
    return 'unauthorized';
  }
}

// ---------- Mac app lock (Touch ID) ----------
const appLock = new AppLock(path.join(DATA_DIR, 'secrets', 'app-token.sha256'));

function sendLocked(res, status, p) {
  if (p.startsWith('/api/')) return send(res, status, { error: 'locked' });
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': AppLock.clearCookie() });
  res.end(LOCKED_PAGE);
}

/** Local requests while the app lock is on. Returns true when it answered the request itself. */
function appGate(req, res, p, url) {
  if (p === '/api/ping') return false;
  if (p === '/auth/unlock' && req.method === 'GET') {
    if (!appLock.checkToken(req.headers['x-study-tracker-token'])) {
      console.warn('Déverrouillage refusé : jeton invalide');
      sendLocked(res, 403, p);
      return true;
    }
    const next = url.searchParams.get('next') || '/';
    const safeNext = /^\/(?!\/)[^\s\\]*$/.test(next) ? next : '/';
    res.writeHead(302, { location: safeNext, 'cache-control': 'no-store', 'set-cookie': AppLock.cookie(appLock.createSession()) });
    res.end();
    return true;
  }
  const session = appLock.sessionFrom(req.headers.cookie);
  if (p === '/auth/lock') {
    if (session) {
      appLock.endSession(session);
      for (const c of clients) if (c.appSession === session) c.end();
    }
    sendLocked(res, 200, p);
    return true;
  }
  if (session) {
    req.appSession = session;
    return false;
  }
  sendLocked(res, 401, p);
  return true;
}

const server = http.createServer(async (req, res) => {
  try {
    // DNS-rebinding, cross-site and remote-access protection; writes also need our custom header.
    const denied = await authorize(req);
    if (denied) return send(res, 403, denied);
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-tracker'] !== '1') return send(res, 403, 'missing header');

    const url = new URL(req.url, `http://${req.headers.host}`);
    const p = decodeURIComponent(url.pathname);
    if (!req.remote && appLock.enabled && appGate(req, res, p, url)) return;

    if (p.startsWith('/api/')) {
      if (study.rollover()) notify();
      for (const r of routes) {
        if (r.method !== req.method && !(req.method === 'HEAD' && r.method === 'GET')) continue;
        const m = p.match(r.pattern);
        if (!m) continue;
        const out = await r.handler(req, m, res, url);
        if (out !== undefined) send(res, 200, out);
        return;
      }
      return send(res, 404, { error: 'not found' });
    }
    // App files live under /v/<version>/…: the version changes whenever a file changes, so no browser or
    // Cloudflare cache can ever serve a stale interface (Cloudflare forces a 4 h cache on .js/.css).
    const versioned = p.match(/^\/v\/[\w-]+\/(.+)$/);
    if (versioned) {
      const rel = versioned[1];
      const cache = { 'cache-control': 'private, max-age=31536000, immutable' };
      if (rel === 'shared/reading.js') return serveStatic(res, path.join(APP_DIR, 'lib'), 'reading.js', cache);
      return serveStatic(res, PUBLIC_DIR, rel, cache);
    }
    const vm = p.match(/^\/vendor\/(preact|htm|pdfjs|katex)\/(.+)$/);
    if (vm) return serveStatic(res, VENDOR[vm[1]], vm[2], { 'cache-control': 'private, max-age=86400' });
    if (p === '/' || p === '/index.html') return serveIndex(res);
    return serveStatic(res, PUBLIC_DIR, p.slice(1), { 'cache-control': 'no-store' });
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) send(res, status, { error: e.message || 'error' });
    else res.end();
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`Le port ${PORT} est déjà utilisé. Le tracker tourne peut-être déjà : http://127.0.0.1:${PORT}`);
    process.exit(1);
  }
  throw e;
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Study tracker : http://127.0.0.1:${PORT}`);
  try {
    dailyBackup(db, path.join(DATA_DIR, 'backups'));
  } catch (e) {
    console.error('backup failed', e);
  }
  setInterval(() => {
    try {
      dailyBackup(db, path.join(DATA_DIR, 'backups'));
    } catch (e) {
      console.error('backup failed', e);
    }
  }, 60 * 60 * 1000);
  scanner.start().catch((e) => console.error('scan failed', e));
});

function shutdown() {
  scanner.stop();
  for (const res of clients) res.end();
  server.close();
  db.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
