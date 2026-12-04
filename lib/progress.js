// Pure course-progress computations used by the dashboard (and later by the planner).
import { pairSheets } from './classifier.js';

export function daysBetween(fromIso, toIso) {
  const a = Date.UTC(...fromIso.split('-').map((x, i) => (i === 1 ? x - 1 : +x)));
  const b = Date.UTC(...toIso.split('-').map((x, i) => (i === 1 ? x - 1 : +x)));
  return Math.round((b - a) / 86400000);
}

/**
 * @param {object} a
 * @param {object} a.course        normalized course from config
 * @param {object} a.defaults      config.defaults
 * @param {Array}  a.files         files of this course: {path, name, kind, number, pages}
 * @param {object} a.progress      {my_page, frontier} (frontier may be null)
 * @param {Set<number>} a.sheetsDone
 * @param {number|null} a.measuredPagesPerHour  from timed sessions (milestone 2), null if unknown
 * @param {string} a.today         YYYY-MM-DD
 */
export function courseSummary({ course, defaults, files, progress, sheetsDone, measuredPagesPerHour = null, today }) {
  const script = files.find((f) => f.kind === 'script' && f.path === course.scriptPath)
    || files.find((f) => f.kind === 'script');
  const scriptPages = script?.pages ?? null;
  const myPage = Math.max(0, progress?.my_page ?? 0);
  let frontier = progress?.frontier ?? null;
  let frontierSource = 'set';
  if (frontier == null) {
    frontier = !course.lecturesRunning && scriptPages ? scriptPages : null;
    frontierSource = frontier == null ? 'unknown' : 'end';
  }
  if (frontier != null && scriptPages) frontier = Math.min(frontier, scriptPages);

  const pagesPerHour = course.pagesPerHour ?? measuredPagesPerHour ?? defaults.pagesPerHour;
  const readingPagesLeft = frontier == null ? 0 : Math.max(0, frontier - myPage);
  const readingHours = readingPagesLeft / pagesPerHour;

  const pairs = pairSheets(files);
  const released = new Map(pairs.filter((p) => p.sheets.length).map((p) => [p.number, p]));
  const solutions = new Map(pairs.filter((p) => p.solutions.length).map((p) => [p.number, p]));
  const maxReleased = Math.max(0, ...released.keys());
  const total = Math.max(course.expectedSheets, maxReleased, ...[...sheetsDone, 0]);
  const sheets = [];
  for (let n = 1; n <= total; n++) {
    const p = released.get(n);
    sheets.push({
      number: n,
      released: Boolean(p),
      done: sheetsDone.has(n),
      path: p?.sheets[0] ?? null,
      solutionPath: solutions.get(n)?.solutions[0] ?? null,
      duplicate: Boolean(p?.duplicate || solutions.get(n)?.duplicate),
    });
  }
  const done = sheets.filter((s) => s.done).length;
  const openSheets = sheets.length - done;
  const sheetHours = openSheets * course.hoursPerSheet;

  return {
    scriptPath: script?.path ?? course.scriptPath ?? null,
    scriptPages,
    myPage,
    frontier,
    frontierSource,
    pagesPerHour,
    readingPagesLeft,
    readingHours,
    sheets,
    sheetsReleased: released.size,
    sheetsDone: done,
    sheetsExpected: total,
    sheetHours,
    hoursLeft: readingHours + sheetHours,
    examInDays: course.examDate ? daysBetween(today, course.examDate) : null,
  };
}
