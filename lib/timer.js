// Pure study-timer logic. The state is stored in the database so it survives closing the tab or restarting.
// All times are epoch milliseconds. Breaks (paused time) never count as study time.

export const ACTIVITIES = {
  reading: 'Lecture du script',
  lecture: 'Cours',
  sheet: 'Série',
  revision: 'Révision',
  project: 'Projet',
};

export function startTimer({ courseId = null, activity = 'reading', taskId = null, sheetNumber = null, startPage = null }, now) {
  return {
    courseId, activity: ACTIVITIES[activity] ? activity : 'reading', taskId, sheetNumber, startPage,
    startedAt: now, runStartedAt: now, accumMs: 0, pauseStartedAt: null, breakMs: 0,
  };
}

export function pauseTimer(s, now) {
  if (!s || s.runStartedAt == null) return s;
  return { ...s, accumMs: s.accumMs + Math.max(0, now - s.runStartedAt), runStartedAt: null, pauseStartedAt: now };
}

export function resumeTimer(s, now) {
  if (!s || s.pauseStartedAt == null) return s;
  return { ...s, breakMs: s.breakMs + Math.max(0, now - s.pauseStartedAt), pauseStartedAt: null, runStartedAt: now };
}

export function timerTotals(s, now) {
  if (!s) return { studyMs: 0, breakMs: 0, running: false };
  const running = s.runStartedAt != null;
  return {
    studyMs: s.accumMs + (running ? Math.max(0, now - s.runStartedAt) : 0),
    breakMs: s.breakMs + (!running && s.pauseStartedAt != null ? Math.max(0, now - s.pauseStartedAt) : 0),
    running,
  };
}

/** Final numbers when the timer is stopped. */
export function stopTimer(s, now) {
  const t = timerTotals(s, now);
  return { studyMinutes: t.studyMs / 60000, breakMinutes: t.breakMs / 60000, startedAt: s.startedAt, endedAt: now };
}

/** Measured reading speed from sessions that recorded a page range; null until at least 30 min were measured. */
export function measuredPagesPerHour(sessions) {
  let pages = 0;
  let minutes = 0;
  for (const s of sessions) {
    if (s.activity !== 'reading' || s.page_from == null || s.page_to == null) continue;
    const p = s.page_to - s.page_from;
    if (p <= 0 || s.minutes <= 0) continue;
    pages += p;
    minutes += s.minutes;
  }
  return minutes >= 30 ? pages / (minutes / 60) : null;
}
