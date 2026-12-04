// Pure progress & forecast computations: burn-down lines, pace, "needed per day", estimated catch-up dates.
import { addDays, daysBetween, weekday } from './dates.js';

/** Average timed hours per calendar day over the last `days` full days (today excluded). */
export function recentPace(minutesByDate, today, days = 7) {
  let total = 0;
  for (let i = 1; i <= days; i++) total += minutesByDate.get(addDays(today, -i)) || 0;
  return total / 60 / days;
}

/** Study days from `from` to `to` inclusive (weekly days off and one-off days off excluded). */
export function studyDays(from, to, weeklyOff = [], daysOff = []) {
  if (!to || to < from) return 0;
  const off = new Set(daysOff);
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (!weeklyOff.includes(weekday(d)) && !off.has(d)) n++;
  return n;
}

/** Date the work runs out at `hoursPerDay` (calendar days), or null if the pace is zero. */
export function finishAtPace(hoursLeft, hoursPerDay, today) {
  if (hoursLeft <= 0.01) return today;
  if (!(hoursPerDay > 0)) return null;
  return addDays(today, Math.ceil(hoursLeft / hoursPerDay));
}

/**
 * "Plan" line: hours left after each day if the planned tasks are done on their dates.
 * @param {number} hoursLeft today (before today's work)
 * @param {Array<{date:string, minutes:number}>} planned  undone tasks that reduce the work left
 */
export function planLine(hoursLeft, planned, today) {
  const byDate = new Map();
  for (const t of planned) if (t.date && t.date >= today) byDate.set(t.date, (byDate.get(t.date) || 0) + t.minutes / 60);
  const dates = [...byDate.keys()].sort();
  const out = [{ date: addDays(today, -1), left: hoursLeft }];
  let left = hoursLeft;
  for (const d of dates) {
    left = Math.max(0, left - byDate.get(d));
    out.push({ date: d, left });
  }
  return out;
}

/** Straight line at the recent pace, from today until zero (or `until`). */
export function paceLine(hoursLeft, pace, today, until) {
  const out = [{ date: addDays(today, -1), left: hoursLeft }];
  if (!(pace > 0)) {
    if (until) out.push({ date: until, left: hoursLeft });
    return out;
  }
  const end = finishAtPace(hoursLeft, pace, today);
  out.push({ date: end, left: 0 });
  return out;
}

/**
 * Everything the forecast view needs for one scope (whole semester or one course).
 */
export function forecast({ today, hoursLeft, snapshots = [], planned = [], minutesByDate, target, weeklyOff, daysOff }) {
  const pace = recentPace(minutesByDate, today);
  const days = target ? studyDays(today, target, weeklyOff, daysOff) : 0;
  const neededPerStudyDay = target ? (days > 0 ? hoursLeft / days : Infinity) : null;
  const weeksLeft = target ? Math.max(1 / 7, (daysBetween(today, target) + 1) / 7) : null;
  const neededPerWeek = target ? hoursLeft / weeksLeft : null;
  const recentPerWeek = pace * 7;
  const plan = planLine(hoursLeft, planned, today);
  const planFinish = hoursLeft <= 0.01 ? today : plan.at(-1).left <= 0.01 ? plan.at(-1).date : null;
  return {
    hoursLeft,
    pace,
    recentPerWeek,
    neededPerStudyDay,
    neededPerWeek,
    behind: neededPerWeek != null && neededPerWeek > 0.01 ? recentPerWeek < 0.8 * neededPerWeek : false,
    finishAtPace: finishAtPace(hoursLeft, pace, today),
    planFinish,
    actual: snapshots.map((s) => ({ date: s.date, left: s.hours_left })),
    plan,
    paceLine: paceLine(hoursLeft, pace, today, target),
  };
}
