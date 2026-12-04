// Pure planner: turns the remaining work into tasks spread over the days, within each day's capacity.
import { addDays, daysBetween, weekday, mondayOf, timeToMinutes } from './dates.js';

const MIN_READING_MIN = 45; // shortest reading task the planner creates by splitting
const fmtShort = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

/**
 * Study capacity of one day, in minutes.
 * capacity = hours per day − blocked routine time (blocks without course) − buffer %.
 */
export function dayCapacity(date, semester, defaults = {}) {
  const off = semester.weeklyDaysOff.includes(weekday(date)) || semester.daysOff.includes(date);
  const blocks = semester.routine.filter((b) => b.weekday === weekday(date));
  const len = (b) => Math.max(0, timeToMinutes(b.end) - timeToMinutes(b.start));
  const blocked = blocks.filter((b) => !b.courseId).reduce((a, b) => a + len(b), 0);
  const buffer = (semester.bufferPercent ?? defaults.bufferPercent ?? 10) / 100;
  const total = semester.hoursPerDay * 60;
  return {
    off,
    total,
    blocked,
    capacity: off ? 0 : Math.max(0, Math.round(total * (1 - buffer) - blocked)),
    studyBlocks: off ? [] : blocks.filter((b) => b.courseId).map((b) => ({ ...b, minutes: len(b) })),
  };
}

/** Estimated release date of every sheet (released ones: when the file appeared). */
export function sheetReleaseDates(sheets, { today, startDate, endDate = null }) {
  const known = sheets.filter((s) => s.released && s.releasedAt).sort((a, b) => a.number - b.number);
  const anchor = known.at(-1);
  const out = new Map();
  for (const s of sheets) {
    if (s.released) out.set(s.number, s.releasedAt || today);
    else if (anchor) out.set(s.number, addDays(anchor.releasedAt, 7 * (s.number - anchor.number)));
    else if (startDate) out.set(s.number, addDays(startDate, 7 * (s.number - 1)));
    else out.set(s.number, addDays(today, 7 * s.number));
    // Sheets are not released after the last week of the semester.
    if (!s.released && endDate && out.get(s.number) > addDays(endDate, -7)) out.set(s.number, [addDays(endDate, -7), today].sort().at(-1));
  }
  return out;
}

/** Remaining work of one course as plan items (not yet given a date). */
export function workItems(course, { today, semester, kept }) {
  const items = [];
  const keptOf = kept.filter((t) => t.courseId === course.id && !t.done);
  const doneOrKept = kept.filter((t) => t.courseId === course.id);

  // Reading: from "my page" (or after kept reading tasks) up to the lecture frontier, in ~2 h chunks.
  const pph = course.pagesPerHour;
  let start = Math.max(course.myPage ?? 0, ...keptOf.filter((t) => t.kind === 'reading' && t.pageTo).map((t) => t.pageTo));
  const end = course.frontier ?? 0;
  if (pph > 0 && end > start) {
    const chunk = Math.max(1, Math.round(2 * pph));
    const ranges = [];
    for (let a = start; a < end; a += chunk) ranges.push([a, Math.min(end, a + chunk)]);
    // A short tail (< 1/3 of a block) is merged into the previous block instead of becoming its own scrap.
    if (ranges.length > 1) {
      const [a, b] = ranges.at(-1);
      if (b - a < chunk / 3) {
        ranges.pop();
        ranges.at(-1)[1] = b;
      }
    }
    ranges.forEach(([a, b], seq) => items.push({ courseId: course.id, kind: 'reading', pageFrom: a + 1, pageTo: b,
      minutes: ((b - a) / pph) * 60, earliest: today, due: null, seq }));
  }

  // Sheets: every open sheet, released or still expected.
  const release = sheetReleaseDates(course.sheets, { today, startDate: semester.startDate, endDate: semester.endDate });
  const keptSheets = new Set(doneOrKept.filter((t) => t.kind === 'sheet').map((t) => String(t.ref)));
  for (const s of course.sheets) {
    if (s.done || keptSheets.has(String(s.number))) continue;
    const rel = release.get(s.number);
    const earliest = rel > today ? rel : today;
    let due = addDays(rel, 7);
    if (due < today) due = today;
    if (course.examDate && due > course.examDate) due = course.examDate;
    if (due < earliest) due = earliest;
    items.push({ courseId: course.id, kind: 'sheet', ref: String(s.number), released: s.released,
      minutes: course.hoursPerSheet * 60, earliest, due, seq: 1000 + s.number });
  }

  // Keeping up with new lectures, every week until the end of the semester.
  if (course.lecturesRunning && course.lectureHoursPerWeek > 0 && semester.endDate) {
    const keptWeeks = new Set(doneOrKept.filter((t) => t.kind === 'lectures').map((t) => t.ref));
    for (let mon = mondayOf(today); mon <= semester.endDate; mon = addDays(mon, 7)) {
      if (keptWeeks.has(mon)) continue;
      items.push({ courseId: course.id, kind: 'lectures', ref: mon, minutes: course.lectureHoursPerWeek * 60,
        earliest: mon > today ? mon : today, due: addDays(mon, 6), seq: 2000 + daysBetween(today, mon) });
    }
  }
  return items;
}

function titleFor(item, course) {
  if (item.kind === 'reading') return `${course.short} — lire p. ${item.pageFrom}–${item.pageTo}`;
  if (item.kind === 'sheet') return `${course.short} — série ${item.ref}`;
  if (item.kind === 'lectures') return `${course.short} — suivre le cours (sem. du ${fmtShort(item.ref)})`;
  return course.short;
}

/**
 * Build the plan.
 * @param {object} a
 * @param {string} a.today
 * @param {object} a.semester    normalized semester (dates, hoursPerDay, routine, days off…)
 * @param {object} a.defaults    config.defaults
 * @param {Array}  a.courses     [{id, short, lecturesRunning, lectureHoursPerWeek, hoursPerSheet, examDate,
 *                                 myPage, frontier, pagesPerHour, sheets:[{number, released, releasedAt, done}]}]
 * @param {Array}  a.kept        tasks that stay as they are (done, moved by hand, own tasks):
 *                               [{date, courseId, kind, ref, minutes, done, pageTo}]
 * @returns {{tasks: Array, unplaced: Array}}
 */
export function buildPlan({ today, semester, defaults, courses, kept = [], horizonDays = 366 }) {
  const byId = new Map(courses.map((c) => [c.id, c]));
  let items = courses.flatMap((c) => workItems(c, { today, semester, kept }));
  const maxCourse = (defaults.maxCourseHoursPerDay ?? 5) * 60;
  const routineEnd = semester.endDate ?? addDays(today, 60);
  const tasks = [];

  const keptOn = new Map();
  for (const t of kept) {
    if (!t.date || t.date < today) continue;
    if (!keptOn.has(t.date)) keptOn.set(t.date, []);
    keptOn.get(t.date).push(t);
  }

  for (let i = 0; i <= horizonDays; i++) {
    const d = addDays(today, i);
    if (!items.length && d > routineEnd) break;
    const cap = dayCapacity(d, semester, defaults);
    if (cap.off) continue;
    let used = 0;
    let work = 0; // minutes of non-routine work placed this day
    const perCourse = new Map();
    const add = (c, m) => perCourse.set(c, (perCourse.get(c) || 0) + m);
    for (const t of keptOn.get(d) || []) {
      used += t.minutes;
      if (t.kind !== 'routine') work += t.minutes;
      if (t.courseId) add(t.courseId, t.minutes);
    }

    // Routine blocks with a course become recurring study tasks.
    if (d <= routineEnd) {
      for (const b of cap.studyBlocks) {
        const course = byId.get(b.courseId);
        if (!course || (keptOn.get(d) || []).some((t) => t.kind === 'routine' && t.ref === b.id)) continue;
        tasks.push({ date: d, courseId: b.courseId, kind: 'routine', ref: b.id, minutes: b.minutes, due: null,
          title: `${course.short} — ${b.label || 'étude'} (${b.start}–${b.end})` });
        used += b.minutes;
        add(b.courseId, b.minutes);
      }
    }

    for (;;) {
      const remaining = cap.capacity - used;
      if (remaining < 15) break;
      const left = new Map();
      for (const it of items) left.set(it.courseId, (left.get(it.courseId) || 0) + it.minutes);
      const firstReading = new Map();
      for (const it of items) if (it.kind === 'reading' && !firstReading.has(it.courseId)) firstReading.set(it.courseId, it);
      const urgent = (it) => it.due && daysBetween(d, it.due) <= 7;
      const cands = items
        .filter((it) => it.earliest <= d && (it.kind !== 'reading' || firstReading.get(it.courseId) === it))
        .sort((a, b) => {
          const ua = urgent(a);
          const ub = urgent(b);
          if (ua !== ub) return ua ? -1 : 1;
          if (ua && a.due !== b.due) return a.due < b.due ? -1 : 1;
          if (!ua && a.courseId !== b.courseId) return left.get(b.courseId) - left.get(a.courseId);
          return a.seq - b.seq;
        });

      let placed = false;
      for (const it of cands) {
        const courseRoom = urgent(it) ? Infinity : maxCourse - (perCourse.get(it.courseId) || 0);
        const room = Math.min(remaining, courseRoom);
        const course = byId.get(it.courseId);
        let take = null;
        if (it.minutes <= room + 15) {
          take = it;
          items = items.filter((x) => x !== it);
        } else if (it.kind === 'reading' && room >= MIN_READING_MIN) {
          // Split a reading block to fill the end of a day, but never into pieces shorter than ~45 min.
          const pph = course.pagesPerHour;
          const pages = Math.floor((room / 60) * pph);
          const minPages = Math.max(1, Math.ceil((MIN_READING_MIN / 60) * pph));
          const total = it.pageTo - it.pageFrom + 1;
          if (pages >= minPages && total - pages >= minPages) {
            take = { ...it, pageTo: it.pageFrom + pages - 1, minutes: (pages / pph) * 60 };
            it.pageFrom += pages;
            it.minutes = ((it.pageTo - it.pageFrom + 1) / pph) * 60;
          }
        } else if (work === 0 && it.minutes > cap.capacity) {
          take = it; // bigger than a whole day: give it a day of its own
          items = items.filter((x) => x !== it);
        }
        if (!take) continue;
        tasks.push({ date: d, courseId: take.courseId, kind: take.kind, ref: take.ref ?? (take.kind === 'reading' ? `${take.pageFrom}-${take.pageTo}` : null),
          minutes: Math.round(take.minutes), due: take.due, pageFrom: take.pageFrom ?? null, pageTo: take.pageTo ?? null,
          title: titleFor(take, course) });
        used += take.minutes;
        work += take.minutes;
        add(take.courseId, take.minutes);
        placed = true;
        break;
      }
      if (!placed) break;
    }
  }
  return { tasks, unplaced: items };
}
