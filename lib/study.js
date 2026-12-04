// Study data layer: course state, timer, sessions, plan, daily rollover, time statistics and forecast.
// Talks to the database; the decisions themselves live in the pure modules (planner, timer, forecast, progress).
import { activeSemester } from './config.js';
import { localDate } from './db.js';
import { courseSummary } from './progress.js';
import { buildPlan, dayCapacity } from './planner.js';
import { startTimer, pauseTimer, resumeTimer, timerTotals, stopTimer, measuredPagesPerHour, ACTIVITIES } from './timer.js';
import { forecast } from './forecast.js';
import { addDays, mondayOf, maxIso } from './dates.js';

export class StudyError extends Error {
  constructor(status, msg) {
    super(msg);
    this.status = status;
  }
}

export function createStudy({ db, store }) {
  const q = (sql) => db.prepare(sql);
  const now = () => Date.now();
  const today = () => localDate();
  const tx = (fn) => {
    db.exec('BEGIN');
    try {
      const r = fn();
      db.exec('COMMIT');
      return r;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  const meta = {
    get: (k) => q('SELECT value FROM meta WHERE key = ?').get(k)?.value ?? null,
    set: (k, v) => q('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v),
  };

  function activeSem() {
    const s = activeSemester(store.config);
    if (!s) throw new StudyError(400, 'no active semester');
    return s;
  }
  function courseOf(sem, courseId) {
    const c = sem.courses.find((x) => x.id === courseId);
    if (!c) throw new StudyError(404, 'unknown course');
    return c;
  }

  // ---------- files & course state ----------
  function effectiveFiles(semesterId, { includeMissing = false } = {}) {
    const rows = q(`SELECT f.*, p.pages, p.encrypted FROM files f
      LEFT JOIN page_cache p ON p.path = f.path AND p.mtime = f.mtime AND p.size = f.size
      WHERE f.semester_id = ? ${includeMissing ? '' : 'AND f.missing = 0'} ORDER BY f.rel COLLATE NOCASE`).all(semesterId);
    return rows.map((r) => ({
      path: r.path, name: r.name, rel: r.rel, root: r.root, role: r.role, ext: r.ext, size: r.size, mtime: r.mtime,
      courseId: r.ov_course ?? r.course_id, autoCourseId: r.course_id,
      kind: r.ov_kind ?? r.kind, autoKind: r.kind,
      number: r.ov_number ?? r.number, autoNumber: r.number,
      corrected: r.ov_course != null || r.ov_kind != null || r.ov_number != null,
      status: r.status, firstSeen: r.first_seen, missing: Boolean(r.missing),
      pages: r.pages ?? null, encrypted: Boolean(r.encrypted),
    }));
  }

  const getProgress = (courseId) => q('SELECT my_page, frontier FROM course_progress WHERE course_id = ?').get(courseId) || { my_page: 0, frontier: null };
  const getSheetsDone = (courseId) => new Set(q('SELECT number FROM sheet_status WHERE course_id = ? AND done_at IS NOT NULL').all(courseId).map((r) => r.number));
  const sessionsOf = (semId, courseId) => (courseId
    ? q('SELECT * FROM sessions WHERE semester_id = ? AND course_id = ?').all(semId, courseId)
    : q('SELECT * FROM sessions WHERE semester_id = ?').all(semId));

  /** Full state of every course of the active semester (summary uses the measured reading speed). */
  function courseStates(sem = activeSem()) {
    const files = effectiveFiles(sem.id);
    const t = today();
    return sem.courses.map((course) => {
      const mine = files.filter((f) => f.courseId === course.id && f.kind !== 'ignored');
      const measured = measuredPagesPerHour(sessionsOf(sem.id, course.id));
      const summary = courseSummary({
        course, defaults: store.config.defaults, files: mine, progress: getProgress(course.id),
        sheetsDone: getSheetsDone(course.id), measuredPagesPerHour: measured, today: t,
      });
      // Release date of a sheet ≈ the earliest of "first seen by the scanner" and the file's own date.
      const releasedAt = new Map();
      for (const f of mine) {
        if (f.kind !== 'sheet' || f.number == null) continue;
        const d = [f.firstSeen.slice(0, 10), localDate(new Date(f.mtime))].sort()[0];
        if (!releasedAt.has(f.number) || d < releasedAt.get(f.number)) releasedAt.set(f.number, d);
      }
      return { course, summary, files: mine, measuredPagesPerHour: measured, releasedAt };
    });
  }

  function setProgress(courseId, { myPage, frontier }) {
    const cur = getProgress(courseId);
    const mp = myPage === undefined ? cur.my_page : Math.max(0, Math.round(myPage));
    const fr = frontier === undefined ? cur.frontier : frontier === null ? null : Math.max(0, Math.round(frontier));
    q(`INSERT INTO course_progress (course_id, my_page, frontier, updated) VALUES (?, ?, ?, ?)
      ON CONFLICT(course_id) DO UPDATE SET my_page = excluded.my_page, frontier = excluded.frontier, updated = excluded.updated`)
      .run(courseId, mp, fr, new Date().toISOString());
    if (mp !== cur.my_page) syncReadingTasks(courseId, mp);
  }

  /** Reading tasks whose last page is at or before "my page" are done; later ones are not. */
  function syncReadingTasks(courseId, myPage) {
    const stamp = new Date().toISOString();
    q("UPDATE tasks SET done_at = ? WHERE course_id = ? AND kind = 'reading' AND done_at IS NULL AND page_to IS NOT NULL AND page_to <= ?")
      .run(stamp, courseId, myPage);
    q("UPDATE tasks SET done_at = NULL WHERE course_id = ? AND kind = 'reading' AND done_at IS NOT NULL AND page_to IS NOT NULL AND page_to > ?")
      .run(courseId, myPage);
  }

  function setSheetDone(courseId, number, done) {
    const stamp = done ? new Date().toISOString() : null;
    q(`INSERT INTO sheet_status (course_id, number, done_at) VALUES (?, ?, ?)
      ON CONFLICT(course_id, number) DO UPDATE SET done_at = excluded.done_at`).run(courseId, number, stamp);
    q("UPDATE tasks SET done_at = ? WHERE course_id = ? AND kind = 'sheet' AND ref = ?").run(stamp, courseId, String(number));
  }

  // ---------- tasks ----------
  const taskRow = (id) => q('SELECT * FROM tasks WHERE id = ?').get(id);

  function setTaskDone(id, done) {
    const t = taskRow(id);
    if (!t) throw new StudyError(404, 'unknown task');
    tx(() => {
      q('UPDATE tasks SET done_at = ? WHERE id = ?').run(done ? new Date().toISOString() : null, id);
      if (t.kind === 'sheet' && t.course_id && t.ref != null) setSheetDone(t.course_id, Number(t.ref), done);
      if (t.kind === 'reading' && t.course_id && t.page_to != null) {
        const cur = getProgress(t.course_id).my_page;
        if (done && t.page_to > cur) setProgress(t.course_id, { myPage: t.page_to });
        if (!done && cur >= t.page_from) setProgress(t.course_id, { myPage: t.page_from - 1 });
      }
    });
  }

  function nextStudyDay(sem, from) {
    for (let i = 1; i <= 60; i++) {
      const d = addDays(from, i);
      if (dayCapacity(d, sem, store.config.defaults).capacity > 0) return d;
    }
    return addDays(from, 1);
  }

  function moveTask(id, date) {
    const t = taskRow(id);
    if (!t) throw new StudyError(404, 'unknown task');
    const sem = activeSem();
    const target = date === 'next' ? nextStudyDay(sem, maxIso(t.date, today()) ?? today()) : date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(target)) throw new StudyError(400, 'bad date');
    q('UPDATE tasks SET date = ?, pinned = 1 WHERE id = ?').run(target, id);
    return target;
  }

  function addTask({ title, courseId = null, date, minutes = 60 }) {
    const sem = activeSem();
    if (courseId) courseOf(sem, courseId);
    const t = String(title || '').trim().slice(0, 200);
    if (!t) throw new StudyError(400, 'title required');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new StudyError(400, 'bad date');
    const m = Math.max(5, Math.min(16 * 60, Math.round(Number(minutes) || 60)));
    const r = q(`INSERT INTO tasks (semester_id, course_id, date, title, kind, minutes, custom, created)
      VALUES (?, ?, ?, ?, 'custom', ?, 1, ?)`).run(sem.id, courseId, date, t, m, new Date().toISOString());
    return Number(r.lastInsertRowid);
  }

  function deleteTask(id) {
    q('DELETE FROM tasks WHERE id = ?').run(id);
  }

  /** A sheet confirmed in the inbox gets a task (planned on the next rebuild). */
  function createSheetTask(sem, course, number) {
    if (q("SELECT id FROM tasks WHERE semester_id = ? AND course_id = ? AND kind = 'sheet' AND ref = ?").get(sem.id, course.id, String(number))) return null;
    if (getSheetsDone(course.id).has(number)) return null;
    q(`INSERT INTO tasks (semester_id, course_id, date, title, kind, ref, minutes, created)
      VALUES (?, ?, NULL, ?, 'sheet', ?, ?, ?)`).run(sem.id, course.id, `${course.short} — série ${number}`, String(number),
      Math.round(course.hoursPerSheet * 60), new Date().toISOString());
    return true;
  }

  // ---------- plan ----------
  const planKey = (semId) => `plan:${semId}`;
  const planInfo = (semId) => JSON.parse(meta.get(planKey(semId)) || 'null');

  function rebuildPlan(sem = activeSem()) {
    const t = today();
    const states = courseStates(sem);
    return tx(() => {
      // Generated, unfinished tasks are rebuilt; done tasks, tasks moved by hand (📌) and own tasks stay.
      q('DELETE FROM tasks WHERE semester_id = ? AND done_at IS NULL AND custom = 0 AND pinned = 0').run(sem.id);
      // Overdue kept tasks roll forward to today; missed routine blocks are dropped.
      q("DELETE FROM tasks WHERE semester_id = ? AND done_at IS NULL AND kind = 'routine' AND date < ?").run(sem.id, t);
      q('UPDATE tasks SET date = ? WHERE semester_id = ? AND done_at IS NULL AND (date IS NULL OR date < ?)').run(t, sem.id, t);

      const kept = q('SELECT * FROM tasks WHERE semester_id = ?').all(sem.id).map((r) => ({
        date: r.date, courseId: r.course_id, kind: r.kind, ref: r.ref, minutes: r.minutes, done: r.done_at != null, pageTo: r.page_to,
      }));
      const courses = states.map(({ course, summary, releasedAt }) => ({
        id: course.id, short: course.short, lecturesRunning: course.lecturesRunning, lectureHoursPerWeek: course.lectureHoursPerWeek,
        hoursPerSheet: course.hoursPerSheet, examDate: course.examDate,
        myPage: summary.myPage, frontier: summary.frontier, pagesPerHour: summary.pagesPerHour,
        sheets: summary.sheets.map((s) => ({ number: s.number, released: s.released, done: s.done, releasedAt: releasedAt.get(s.number) ?? null })),
      }));
      const { tasks, unplaced } = buildPlan({ today: t, semester: sem, defaults: store.config.defaults, courses, kept });
      const ins = q(`INSERT INTO tasks (semester_id, course_id, date, title, kind, ref, minutes, due, page_from, page_to, sort, created)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const created = new Date().toISOString();
      tasks.forEach((x, i) => ins.run(sem.id, x.courseId, x.date, x.title, x.kind, x.ref ?? null, x.minutes, x.due ?? null,
        x.pageFrom ?? null, x.pageTo ?? null, i, created));
      const prev = planInfo(sem.id);
      meta.set(planKey(sem.id), JSON.stringify({ created: prev?.created ?? t, built: new Date().toISOString(), unplaced: unplaced.length }));
      snapshot(sem, states);
      return { tasks: tasks.length, unplaced: unplaced.length };
    });
  }

  /**
   * Delete the plan: every task it generated (done or not, dated or not) goes; your own tasks (+ Tâche) stay.
   * Progress (my page, sheets done), timed sessions and the daily progress points are kept.
   */
  function deletePlan(sem = activeSem()) {
    return tx(() => {
      const r = q('DELETE FROM tasks WHERE semester_id = ? AND custom = 0').run(sem.id);
      q('DELETE FROM meta WHERE key = ?').run(planKey(sem.id));
      return { deleted: Number(r.changes) };
    });
  }

  function snapshot(sem = activeSem(), states = courseStates(sem)) {
    const t = today();
    const up = q(`INSERT INTO snapshots (semester_id, date, course_id, hours_left) VALUES (?, ?, ?, ?)
      ON CONFLICT(semester_id, date, course_id) DO UPDATE SET hours_left = excluded.hours_left`);
    let total = 0;
    for (const s of states) {
      up.run(sem.id, t, s.course.id, s.summary.hoursLeft);
      total += s.summary.hoursLeft;
    }
    up.run(sem.id, t, '*', total);
  }

  /** First request of each day: overdue work rolls forward (plan rebuilt from today) and progress is recorded. */
  function rollover() {
    const sem = activeSemester(store.config);
    if (!sem) return false;
    const key = `rollover:${sem.id}`;
    if (meta.get(key) === today()) return false;
    meta.set(key, today());
    if (planInfo(sem.id)) rebuildPlan(sem);
    else snapshot(sem);
    return true;
  }

  // ---------- timer ----------
  function readTimer() {
    const r = q('SELECT * FROM timer WHERE id = 1').get();
    if (!r) return null;
    return {
      semesterId: r.semester_id, courseId: r.course_id, activity: r.activity, taskId: r.task_id, sheetNumber: r.sheet_number,
      startPage: r.start_page, startedAt: r.started_at, runStartedAt: r.run_started_at, accumMs: r.accum_ms,
      pauseStartedAt: r.pause_started_at, breakMs: r.break_ms,
    };
  }
  function writeTimer(s) {
    q('DELETE FROM timer').run();
    if (!s) return;
    q(`INSERT INTO timer (id, semester_id, course_id, activity, task_id, sheet_number, start_page, started_at, run_started_at,
      accum_ms, pause_started_at, break_ms) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(s.semesterId, s.courseId, s.activity, s.taskId, s.sheetNumber, s.startPage, s.startedAt, s.runStartedAt,
        s.accumMs, s.pauseStartedAt, s.breakMs);
  }
  function timerView() {
    const s = readTimer();
    if (!s) return { timer: null, now: now() };
    const totals = timerTotals(s, now());
    const task = s.taskId ? taskRow(s.taskId) : null;
    // Page reached in the built-in reader (main script of the timed course), proposed in the stop dialog.
    let readerPage = null;
    const course = s.courseId ? activeSemester(store.config)?.courses.find((c) => c.id === s.courseId) : null;
    if (course?.scriptPath) {
      const r = q('SELECT page, updated FROM reader_state WHERE path = ?').get(course.scriptPath);
      if (r && Date.parse(r.updated) >= s.startedAt) readerPage = r.page;
    }
    return { timer: { ...s, ...totals, readerPage, task: task ? { id: task.id, title: task.title, kind: task.kind, ref: task.ref } : null }, now: now() };
  }

  function timerStart({ courseId = null, activity = 'reading', taskId = null, sheetNumber = null }) {
    const sem = activeSem();
    if (readTimer()) throw new StudyError(409, 'a timer is already running');
    let task = null;
    if (taskId != null) {
      task = taskRow(Number(taskId));
      if (!task) throw new StudyError(404, 'unknown task');
      courseId = task.course_id;
      if (task.kind === 'sheet') {
        activity = 'sheet';
        sheetNumber = Number(task.ref);
      } else if (task.kind === 'reading' || task.kind === 'lectures') activity = 'reading';
    }
    if (courseId) courseOf(sem, courseId);
    const startPage = courseId ? getProgress(courseId).my_page : null;
    const s = startTimer({ courseId, activity, taskId: task?.id ?? null, sheetNumber: sheetNumber != null ? Number(sheetNumber) : null, startPage }, now());
    writeTimer({ ...s, semesterId: sem.id });
    return timerView();
  }
  function timerPause() {
    const s = readTimer();
    if (s) writeTimer({ ...pauseTimer(s, now()), semesterId: s.semesterId });
    return timerView();
  }
  function timerResume() {
    const s = readTimer();
    if (s) writeTimer({ ...resumeTimer(s, now()), semesterId: s.semesterId });
    return timerView();
  }
  function timerDiscard() {
    writeTimer(null);
    return timerView();
  }

  function timerStop({ minutes, pageTo, sheetNumber, sheetDone, focus, note, taskDone }) {
    const s = readTimer();
    if (!s) throw new StudyError(409, 'no timer running');
    const r = stopTimer(s, now());
    const studyMin = minutes != null && minutes !== '' ? Math.max(0, Math.min(24 * 60, Number(minutes))) : r.studyMinutes;
    const pTo = pageTo != null && pageTo !== '' ? Math.max(0, Math.round(Number(pageTo))) : null;
    const sheet = sheetNumber != null && sheetNumber !== '' ? Math.round(Number(sheetNumber)) : s.sheetNumber;
    const f = focus != null && focus !== '' ? Math.max(1, Math.min(5, Math.round(Number(focus)))) : null;
    tx(() => {
      q(`INSERT INTO sessions (semester_id, course_id, activity, task_id, date, started_at, ended_at, minutes, break_minutes,
        page_from, page_to, sheet_number, sheet_done, focus, note, manual) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`)
        .run(s.semesterId, s.courseId, s.activity, s.taskId, localDate(new Date(s.startedAt)), s.startedAt, r.endedAt,
          studyMin, r.breakMinutes, pTo != null ? s.startPage : null, pTo, sheet ?? null, sheetDone ? 1 : 0, f,
          note ? String(note).slice(0, 1000) : null);
      if (s.courseId && pTo != null) setProgress(s.courseId, { myPage: pTo });
      if (s.courseId && sheetDone && sheet != null) setSheetDone(s.courseId, sheet, true);
      if (taskDone && s.taskId && taskRow(s.taskId)) q('UPDATE tasks SET done_at = ? WHERE id = ?').run(new Date().toISOString(), s.taskId);
      writeTimer(null);
    });
    return timerView();
  }

  function addManualSession({ courseId = null, activity = 'reading', date, start = '09:00', minutes, pageFrom, pageTo, focus, note }) {
    const sem = activeSem();
    if (courseId) courseOf(sem, courseId);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new StudyError(400, 'bad date');
    const m = Math.max(1, Math.min(24 * 60, Number(minutes) || 0));
    const [y, mo, d] = date.split('-').map(Number);
    const [h, mi] = (/^\d{2}:\d{2}$/.test(start) ? start : '09:00').split(':').map(Number);
    const startMs = new Date(y, mo - 1, d, h, mi).getTime();
    const pf = pageFrom != null && pageFrom !== '' ? Number(pageFrom) : null;
    const pt = pageTo != null && pageTo !== '' ? Number(pageTo) : null;
    q(`INSERT INTO sessions (semester_id, course_id, activity, date, started_at, ended_at, minutes, break_minutes, page_from, page_to,
      focus, note, manual) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 1)`)
      .run(sem.id, courseId, ACTIVITIES[activity] ? activity : 'reading', date, startMs, startMs + m * 60000, m, pf, pt,
        focus ? Math.max(1, Math.min(5, Number(focus))) : null, note ? String(note).slice(0, 1000) : null);
  }
  const deleteSession = (id) => q('DELETE FROM sessions WHERE id = ?').run(id);

  // ---------- views ----------
  const taskOut = (r) => ({
    id: r.id, courseId: r.course_id, date: r.date, title: r.title, kind: r.kind, ref: r.ref, minutes: r.minutes,
    done: r.done_at != null, pinned: Boolean(r.pinned), custom: Boolean(r.custom), due: r.due, pageFrom: r.page_from, pageTo: r.page_to,
  });
  const minutesByDate = (semId, courseId) => {
    const rows = courseId
      ? q('SELECT date, SUM(minutes) m FROM sessions WHERE semester_id = ? AND course_id = ? GROUP BY date').all(semId, courseId)
      : q('SELECT date, SUM(minutes) m FROM sessions WHERE semester_id = ? GROUP BY date').all(semId);
    return new Map(rows.map((r) => [r.date, r.m]));
  };

  function todayView() {
    const sem = activeSem();
    const t = today();
    const tasksOn = (d) => q('SELECT * FROM tasks WHERE semester_id = ? AND date = ? ORDER BY done_at IS NOT NULL, sort, id').all(sem.id, d).map(taskOut);
    const tomorrow = nextStudyDay(sem, t);
    const timed = q('SELECT COALESCE(SUM(minutes),0) m, COALESCE(SUM(break_minutes),0) b FROM sessions WHERE semester_id = ? AND date = ?').get(sem.id, t);
    const deadlines = [];
    for (const c of sem.courses) if (c.examDate && c.examDate >= t) deadlines.push({ date: c.examDate, courseId: c.id, label: `Examen ${c.short}${c.examTentative ? ' (provisoire)' : ''}`, kind: 'exam' });
    for (const r of q("SELECT * FROM tasks WHERE semester_id = ? AND done_at IS NULL AND kind = 'sheet' AND due IS NOT NULL AND due <= ? ORDER BY due").all(sem.id, addDays(t, 14))) {
      deadlines.push({ date: r.due, courseId: r.course_id, label: r.title, kind: 'sheet' });
    }
    if (sem.targetDate && sem.targetDate >= t) deadlines.push({ date: sem.targetDate, courseId: null, label: 'Objectif : à jour', kind: 'target' });
    deadlines.sort((a, b) => a.date.localeCompare(b.date));
    return {
      today: t,
      capacity: dayCapacity(t, sem, store.config.defaults),
      tasks: tasksOn(t),
      tomorrow: { date: tomorrow, tasks: tasksOn(tomorrow) },
      unplanned: q('SELECT * FROM tasks WHERE semester_id = ? AND date IS NULL AND done_at IS NULL').all(sem.id).map(taskOut),
      deadlines: deadlines.slice(0, 8),
      timedMinutes: timed.m,
      breakMinutes: timed.b,
      goalMinutes: sem.hoursPerDay * 60,
      plan: planInfo(sem.id),
    };
  }

  function planView(weekOf) {
    const sem = activeSem();
    const t = today();
    const mon = mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(weekOf || '') ? weekOf : t);
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(mon, i);
      const cap = dayCapacity(d, sem, store.config.defaults);
      const tasks = q('SELECT * FROM tasks WHERE semester_id = ? AND date = ? ORDER BY sort, id').all(sem.id, d).map(taskOut);
      days.push({ date: d, off: cap.off, capacity: cap.capacity, blocked: cap.blocked, planned: tasks.reduce((a, x) => a + x.minutes, 0), tasks });
    }
    const states = courseStates(sem);
    const courses = states.map(({ course, summary }) => {
      const open = q("SELECT * FROM tasks WHERE semester_id = ? AND course_id = ? AND done_at IS NULL AND date IS NOT NULL AND kind != 'routine'").all(sem.id, course.id);
      const released = new Set(summary.sheets.filter((s) => s.released).map((s) => String(s.number)));
      const backlog = open.filter((x) => x.kind === 'reading' || (x.kind === 'sheet' && released.has(String(x.ref))));
      return {
        id: course.id, name: course.name, short: course.short, color: course.color, examDate: course.examDate,
        hoursLeft: summary.hoursLeft, plannedHours: open.reduce((a, x) => a + x.minutes, 0) / 60,
        caughtUp: backlog.length ? backlog.map((x) => x.date).sort().at(-1) : t,
        finish: open.length ? open.map((x) => x.date).sort().at(-1) : null,
      };
    });
    return { week: mon, today: t, days, courses, plan: planInfo(sem.id), targetDate: sem.targetDate, endDate: sem.endDate };
  }

  function timeView() {
    const sem = activeSem();
    const t = today();
    const sessions = q('SELECT * FROM sessions WHERE semester_id = ? ORDER BY started_at DESC').all(sem.id);
    const byDate = minutesByDate(sem.id);
    const last14 = [];
    for (let i = 13; i >= 0; i--) {
      const d = addDays(t, -i);
      last14.push({ date: d, minutes: byDate.get(d) || 0 });
    }
    const mon = mondayOf(t);
    let week = 0;
    for (let d = mon; d <= t; d = addDays(d, 1)) week += byDate.get(d) || 0;
    const todayRows = sessions.filter((s) => s.date === t);
    const perCourse = sem.courses.map((c) => {
      const mine = sessions.filter((s) => s.course_id === c.id);
      const study = mine.reduce((a, s) => a + s.minutes, 0);
      const brk = mine.reduce((a, s) => a + s.break_minutes, 0);
      const rated = mine.filter((s) => s.focus);
      const sheetMin = mine.filter((s) => s.activity === 'sheet').reduce((a, s) => a + s.minutes, 0);
      const sheetsDone = new Set(mine.filter((s) => s.sheet_done && s.sheet_number != null).map((s) => s.sheet_number)).size;
      return {
        id: c.id, name: c.name, short: c.short, color: c.color, minutes: study, sessions: mine.length,
        focusRatio: study + brk > 0 ? study / (study + brk) : null,
        focusAvg: rated.length ? rated.reduce((a, s) => a + s.focus, 0) / rated.length : null,
        pagesPerHour: measuredPagesPerHour(mine),
        hoursPerSheet: sheetsDone ? sheetMin / 60 / sheetsDone : null,
      };
    });
    return {
      today: t, goalMinutes: sem.hoursPerDay * 60,
      todayMinutes: byDate.get(t) || 0, todayBreaks: todayRows.reduce((a, s) => a + s.break_minutes, 0),
      weekMinutes: week, last14, perCourse,
      sessions: sessions.slice(0, 200).map((s) => ({
        id: s.id, courseId: s.course_id, activity: s.activity, date: s.date, startedAt: s.started_at, minutes: s.minutes,
        breakMinutes: s.break_minutes, pageFrom: s.page_from, pageTo: s.page_to, sheetNumber: s.sheet_number, sheetDone: Boolean(s.sheet_done),
        focus: s.focus, note: s.note, manual: Boolean(s.manual),
      })),
    };
  }

  function forecastView() {
    const sem = activeSem();
    const t = today();
    const states = courseStates(sem);
    snapshot(sem, states); // today's point of the "actual" line always reflects the current state
    const info = planInfo(sem.id);
    const snaps = q('SELECT * FROM snapshots WHERE semester_id = ? ORDER BY date').all(sem.id);
    const planned = q("SELECT course_id, date, minutes, kind FROM tasks WHERE semester_id = ? AND done_at IS NULL AND date IS NOT NULL AND kind IN ('reading', 'sheet')").all(sem.id);
    const common = { today: t, target: sem.targetDate, weeklyOff: sem.weeklyDaysOff, daysOff: sem.daysOff };
    const totalLeft = states.reduce((a, s) => a + s.summary.hoursLeft, 0);
    const since = info?.created ?? null;
    const snapsFor = (id) => snaps.filter((s) => s.course_id === id && (!since || s.date >= since));
    return {
      today: t, targetDate: sem.targetDate, endDate: sem.endDate, planCreated: since,
      total: forecast({ ...common, hoursLeft: totalLeft, snapshots: snapsFor('*'), planned, minutesByDate: minutesByDate(sem.id) }),
      courses: states.map(({ course, summary }) => ({
        id: course.id, name: course.name, short: course.short, color: course.color, examDate: course.examDate,
        ...forecast({ ...common, hoursLeft: summary.hoursLeft, snapshots: snapsFor(course.id),
          planned: planned.filter((p) => p.course_id === course.id), minutesByDate: minutesByDate(sem.id, course.id) }),
      })),
    };
  }

  // ---------- reader ----------
  /** What the reader needs to know about a PDF: its course, whether it is the main script, where to open. */
  function readerInfo(realPath) {
    const sem = activeSemester(store.config);
    const st = q('SELECT page, zoom FROM reader_state WHERE path = ?').get(realPath);
    let course = sem?.courses.find((c) => c.scriptPath === realPath) || null;
    let isScript = Boolean(course);
    if (!course && sem) {
      const f = q('SELECT course_id, ov_course FROM files WHERE semester_id = ? AND path = ?').get(sem.id, realPath);
      course = f ? sem.courses.find((c) => c.id === (f.ov_course ?? f.course_id)) || null : null;
    }
    const prog = course ? getProgress(course.id) : null;
    return {
      name: realPath.split('/').pop(),
      course: course ? { id: course.id, name: course.name, short: course.short, color: course.color } : null,
      isScript, myPage: isScript ? prog.my_page : null, frontier: isScript ? prog.frontier : null,
      lastPage: st?.page ?? null, zoom: st?.zoom ?? null,
    };
  }
  function saveReaderState(realPath, { page, zoom }) {
    const p = Math.max(1, Math.round(Number(page) || 1));
    const z = typeof zoom === 'string' && /^(page-width|page-fit|auto|\d+(\.\d+)?)$/.test(zoom) ? zoom : null;
    q(`INSERT INTO reader_state (path, page, zoom, updated) VALUES (?, ?, ?, ?)
      ON CONFLICT(path) DO UPDATE SET page = excluded.page, zoom = COALESCE(excluded.zoom, reader_state.zoom), updated = excluded.updated`)
      .run(realPath, p, z, new Date().toISOString());
  }

  return {
    readerInfo, saveReaderState,
    effectiveFiles, courseStates, getProgress, getSheetsDone, setProgress, setSheetDone,
    setTaskDone, moveTask, addTask, deleteTask, createSheetTask,
    rebuildPlan, deletePlan, rollover, planInfo, snapshot,
    timerView, timerStart, timerPause, timerResume, timerStop, timerDiscard, addManualSession, deleteSession,
    todayView, planView, timeView, forecastView,
  };
}
