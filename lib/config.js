// Configuration: load, validate, save atomically (temp file + rename, keeps config.json.bak).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const DEFAULT_IGNORE = {
  names: ['.DS_Store', 'Thumbs.db', 'desktop.ini'],
  extensions: ['.aux', '.log', '.fls', '.fdb_latexmk', '.synctex.gz', '.out', '.toc', '.bbl', '.blg',
    '.nav', '.snm', '.bcf', '.run.xml', '.xdv'],
  prefixes: ['_', '.', '~$'],
  dirs: ['node_modules', '.git', 'venv', '.venv', '__pycache__', 'build'],
};

export function newId(prefix) {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

export function defaultConfig() {
  return {
    version: 1,
    port: 4319,
    subject: '',
    activeSemesterId: null,
    defaults: { pagesPerHour: 6, maxCourseHoursPerDay: 5, bufferPercent: 10 },
    ignore: structuredClone(DEFAULT_IGNORE),
    semesters: [],
    remote: { host: '', teamDomain: '', aud: '' },
    chat: normalizeChat({}),
  };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

const str = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) && v !== '' && v !== null ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const date = (v) => (typeof v === 'string' && DATE_RE.test(v) ? v : null);
const absPath = (v) => {
  const s = str(v, 2000);
  if (!s || s.includes('\0') || !path.isAbsolute(s)) return null;
  return path.normalize(s).replace(/(.)\/+$/, '$1');
};
const strList = (v, max = 100) => (Array.isArray(v) ? v.map((x) => str(x)).filter(Boolean).slice(0, max) : []);

export function normalizeCourse(c) {
  return {
    id: str(c.id, 40) || newId('c'),
    name: str(c.name, 120) || 'Cours sans nom',
    short: str(c.short, 20) || str(c.name, 8) || 'Cours',
    color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#5b5bd6',
    scriptPath: absPath(c.scriptPath),
    sheetsFolder: absPath(c.sheetsFolder),
    extraFolders: Array.isArray(c.extraFolders) ? c.extraFolders.map(absPath).filter(Boolean).slice(0, 20) : [],
    expectedSheets: num(c.expectedSheets, 0, 100, 0),
    hoursPerSheet: num(c.hoursPerSheet, 0, 50, 4),
    lectureHoursPerWeek: num(c.lectureHoursPerWeek, 0, 40, 0),
    examDate: date(c.examDate),
    examTentative: Boolean(c.examTentative),
    lecturesRunning: c.lecturesRunning === undefined ? true : Boolean(c.lecturesRunning),
    pagesPerHour: num(c.pagesPerHour, 0.5, 100, null),
  };
}

export function normalizeRoutineBlock(b) {
  return {
    id: str(b.id, 40) || newId('r'),
    weekday: num(b.weekday, 0, 6, 1), // 0 = Sunday … 6 = Saturday (JS convention)
    start: TIME_RE.test(b.start) ? b.start : '09:00',
    end: TIME_RE.test(b.end) ? b.end : '10:00',
    label: str(b.label, 80) || 'Bloc',
    courseId: str(b.courseId, 40) || null,
  };
}

export function normalizeSemester(s) {
  const courses = Array.isArray(s.courses) ? s.courses.map(normalizeCourse) : [];
  const ids = new Set(courses.map((c) => c.id));
  const routine = (Array.isArray(s.routine) ? s.routine : []).map(normalizeRoutineBlock)
    .map((b) => (b.courseId && !ids.has(b.courseId) ? { ...b, courseId: null } : b));
  return {
    id: str(s.id, 40) || newId('s'),
    name: str(s.name, 80) || 'Nouveau semestre',
    startDate: date(s.startDate),
    endDate: date(s.endDate),
    targetDate: date(s.targetDate),
    hoursPerDay: num(s.hoursPerDay, 0, 16, 4),
    bufferPercent: num(s.bufferPercent, 0, 80, null),
    weeklyDaysOff: Array.isArray(s.weeklyDaysOff)
      ? [...new Set(s.weeklyDaysOff.map((d) => num(d, 0, 6, null)).filter((d) => d !== null))] : [],
    daysOff: Array.isArray(s.daysOff) ? [...new Set(s.daysOff.map(date).filter(Boolean))].sort() : [],
    routine,
    archived: Boolean(s.archived),
    courses,
  };
}

export function normalizeConfig(raw) {
  const d = defaultConfig();
  const c = raw && typeof raw === 'object' ? raw : {};
  const semesters = Array.isArray(c.semesters) ? c.semesters.map(normalizeSemester) : [];
  // Course ids must be unique across the whole config.
  const seen = new Set();
  for (const s of semesters) for (const course of s.courses) {
    while (seen.has(course.id)) course.id = newId('c');
    seen.add(course.id);
  }
  let active = typeof c.activeSemesterId === 'string' ? c.activeSemesterId : null;
  if (!semesters.some((s) => s.id === active)) active = semesters.find((s) => !s.archived)?.id ?? semesters[0]?.id ?? null;
  const ig = c.ignore || {};
  return {
    version: 1,
    port: num(c.port, 1024, 65535, d.port),
    subject: str(c.subject, 40),
    activeSemesterId: active,
    defaults: {
      pagesPerHour: num(c.defaults?.pagesPerHour, 0.5, 100, d.defaults.pagesPerHour),
      maxCourseHoursPerDay: num(c.defaults?.maxCourseHoursPerDay, 0.5, 16, d.defaults.maxCourseHoursPerDay),
      bufferPercent: num(c.defaults?.bufferPercent, 0, 80, d.defaults.bufferPercent),
    },
    ignore: {
      names: ig.names ? strList(ig.names) : d.ignore.names,
      extensions: ig.extensions ? strList(ig.extensions).map((e) => e.toLowerCase()) : d.ignore.extensions,
      prefixes: ig.prefixes ? strList(ig.prefixes) : d.ignore.prefixes,
      dirs: ig.dirs ? strList(ig.dirs) : d.ignore.dirs,
    },
    semesters,
    remote: normalizeRemote(c.remote),
    chat: normalizeChat(c.chat),
  };
}

const EFFORTS = ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh'];

/** ChatGPT settings (the API key itself is never in config.json). */
export function normalizeChat(c = {}) {
  const prices = {};
  if (c?.prices && typeof c.prices === 'object') {
    for (const [model, p] of Object.entries(c.prices).slice(0, 50)) {
      const input = Number(p?.input);
      const output = Number(p?.output);
      if (/^[\w.\-:]{1,80}$/.test(model) && input >= 0 && output >= 0) prices[model] = { input, output };
    }
  }
  const budget = Number(c?.monthlyBudgetUsd);
  return {
    model: typeof c?.model === 'string' && /^[\w.\-:]{1,80}$/.test(c.model) ? c.model : 'gpt-6.2-sol',
    reasoningEffort: EFFORTS.includes(c?.reasoningEffort) ? c.reasoningEffort : '',
    monthlyBudgetUsd: Number.isFinite(budget) && budget > 0 ? Math.min(10000, budget) : null,
    instructions: typeof c?.instructions === 'string' ? c.instructions.slice(0, 8000) : '',
    prices,
  };
}

const HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** Public access through a Cloudflare Tunnel protected by Cloudflare Access. */
export function normalizeRemote(r) {
  const host = typeof r?.host === 'string' ? r.host.trim().toLowerCase() : '';
  const teamDomain = typeof r?.teamDomain === 'string' ? r.teamDomain.trim().toLowerCase() : '';
  const aud = typeof r?.aud === 'string' ? r.aud.trim() : '';
  return {
    host: HOST_RE.test(host) ? host : '',
    teamDomain: HOST_RE.test(teamDomain) && teamDomain.endsWith('.cloudflareaccess.com') ? teamDomain : '',
    aud: /^[0-9a-f]{64}$/.test(aud) ? aud : '',
  };
}

export function activeSemester(config) {
  return config.semesters.find((s) => s.id === config.activeSemesterId) || null;
}

export function findCourse(config, courseId) {
  for (const s of config.semesters) {
    const c = s.courses.find((x) => x.id === courseId);
    if (c) return { semester: s, course: c };
  }
  return null;
}

export class ConfigStore {
  constructor(file) {
    this.file = file;
    this.config = this.load();
  }

  load() {
    if (!fs.existsSync(this.file)) {
      const c = defaultConfig();
      this.write(c);
      return c;
    }
    const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    return normalizeConfig(raw);
  }

  write(config) {
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(config, null, 2) + '\n');
    if (fs.existsSync(this.file)) fs.copyFileSync(this.file, `${this.file}.bak`);
    fs.renameSync(tmp, this.file);
  }

  save(raw) {
    const config = normalizeConfig(raw);
    this.write(config);
    this.config = config;
    return config;
  }
}
