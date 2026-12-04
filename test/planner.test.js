import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayCapacity, buildPlan, sheetReleaseDates, workItems } from '../lib/planner.js';

const sem = (over = {}) => ({
  hoursPerDay: 5, bufferPercent: 0, weeklyDaysOff: [0], daysOff: [], routine: [],
  startDate: '2026-09-14', endDate: null, targetDate: '2026-12-20', ...over,
});
const defaults = { maxCourseHoursPerDay: 5, bufferPercent: 10 };
const course = (over = {}) => ({
  id: 'a', short: 'A', lecturesRunning: false, lectureHoursPerWeek: 0, hoursPerSheet: 3, examDate: null,
  myPage: 0, frontier: 0, pagesPerHour: 6, sheets: [], ...over,
});

test('capacity: hours − blocked routine − buffer, days off are empty', () => {
  const s = sem({ bufferPercent: 10, routine: [{ id: 'r', weekday: 1, start: '10:00', end: '12:00', courseId: null }] });
  assert.equal(dayCapacity('2026-12-07', s).capacity, 300 * 0.9 - 120); // Monday
  assert.equal(dayCapacity('2026-12-08', s).capacity, 270);
  assert.equal(dayCapacity('2026-12-06', s).capacity, 0); // Sunday off
  assert.equal(dayCapacity('2026-12-09', sem({ daysOff: ['2026-12-09'] })).off, true);
  assert.equal(dayCapacity('2026-12-08', sem({ bufferPercent: null }), defaults).capacity, 270);
});

test('reading is cut into ~2 h chunks from my page to the frontier', () => {
  const items = workItems(course({ myPage: 10, frontier: 40 }), { today: '2026-12-01', semester: sem(), kept: [] });
  assert.deepEqual(items.map((i) => [i.pageFrom, i.pageTo]), [[11, 22], [23, 34], [35, 40]]);
});

test('plan respects capacity and the per-course limit, and mixes courses', () => {
  const { tasks, unplaced } = buildPlan({
    today: '2026-12-01', semester: sem(), defaults: { maxCourseHoursPerDay: 3 },
    courses: [course({ id: 'a', short: 'A', frontier: 60 }), course({ id: 'b', short: 'B', frontier: 60 })],
  });
  assert.equal(unplaced.length, 0);
  const byDay = new Map();
  for (const t of tasks) {
    const day = byDay.get(t.date) || { total: 0, a: 0, b: 0 };
    day.total += t.minutes;
    day[t.courseId] += t.minutes;
    byDay.set(t.date, day);
  }
  for (const [, d] of byDay) {
    assert.ok(d.total <= 300 + 15);
    assert.ok(d.a <= 180 + 15 && d.b <= 180 + 15);
  }
  assert.ok(byDay.get('2026-12-01').a > 0 && byDay.get('2026-12-01').b > 0, 'first day mixes both courses');
  // Pages are covered exactly once, in order.
  const pagesA = tasks.filter((t) => t.courseId === 'a').sort((x, y) => x.pageFrom - y.pageFrom);
  assert.equal(pagesA[0].pageFrom, 1);
  for (let i = 1; i < pagesA.length; i++) assert.equal(pagesA[i].pageFrom, pagesA[i - 1].pageTo + 1);
  assert.equal(pagesA.at(-1).pageTo, 60);
});

test('work due within a week goes first', () => {
  const { tasks } = buildPlan({
    today: '2026-12-01', semester: sem({ hoursPerDay: 3 }), defaults,
    courses: [
      course({ id: 'a', short: 'A', frontier: 200 }),
      course({ id: 'b', short: 'B', sheets: [{ number: 1, released: true, releasedAt: '2026-11-28', done: false }] }),
    ],
  });
  const first = tasks.filter((t) => t.date === '2026-12-01');
  assert.equal(first[0].kind, 'sheet');
});

test('expected sheets are not planned before their estimated release', () => {
  const sheets = [
    { number: 1, released: true, releasedAt: '2026-11-24', done: true },
    { number: 2, released: false, done: false },
  ];
  assert.equal(sheetReleaseDates(sheets, { today: '2026-12-01' }).get(2), '2026-12-01');
  const { tasks } = buildPlan({ today: '2026-11-25', semester: sem(), defaults, courses: [course({ sheets })] });
  assert.equal(tasks.find((t) => t.ref === '2').date >= '2026-12-01', true);
});

test('kept tasks use capacity and are not duplicated; done sheets are skipped', () => {
  const sheets = [{ number: 1, released: true, releasedAt: '2026-12-01', done: false }, { number: 2, released: true, releasedAt: '2026-12-01', done: true }];
  const kept = [{ date: '2026-12-01', courseId: 'a', kind: 'sheet', ref: '1', minutes: 180, done: false }];
  const { tasks } = buildPlan({ today: '2026-12-01', semester: sem(), defaults, courses: [course({ sheets })], kept });
  assert.equal(tasks.filter((t) => t.kind === 'sheet').length, 0);
});

test('routine blocks with a course become study tasks; keep-up tasks every week', () => {
  const s = sem({ endDate: '2026-12-20', routine: [{ id: 'r1', weekday: 2, start: '14:00', end: '16:00', courseId: 'a', label: 'Étude' }] });
  const { tasks } = buildPlan({ today: '2026-12-01', semester: s, defaults,
    courses: [course({ lecturesRunning: true, lectureHoursPerWeek: 2 })] });
  assert.equal(tasks.filter((t) => t.kind === 'routine').length, 3); // Tuesdays 1, 8, 15 Dec
  assert.deepEqual(tasks.filter((t) => t.kind === 'lectures').map((t) => t.ref), ['2026-11-30', '2026-12-07', '2026-12-14']);
});

test('a reading task can be split to fill the end of a day', () => {
  const { tasks } = buildPlan({ today: '2026-12-01', semester: sem({ hoursPerDay: 1.5 }), defaults: { maxCourseHoursPerDay: 5 },
    courses: [course({ frontier: 15 })] });
  assert.deepEqual(tasks.map((t) => [t.date, t.pageFrom, t.pageTo]), [['2026-12-01', 1, 9], ['2026-12-02', 10, 15]]);
});

test('reading is never cut into scraps (slow reader, three courses, busy days)', () => {
  const courses = [
    course({ id: 'm', short: 'MDS', pagesPerHour: 3, frontier: 260, sheets: [1, 2, 3].map((n) => ({ number: n, released: true, releasedAt: '2026-11-25', done: false })) }),
    course({ id: 'l', short: 'LSI', pagesPerHour: 6, frontier: 73 }),
    course({ id: 'a', short: 'AIS', pagesPerHour: 35, myPage: 265, frontier: 348, hoursPerSheet: 4,
      sheets: [8, 9].map((n) => ({ number: n, released: true, releasedAt: '2026-11-28', done: false })) }),
  ];
  const { tasks } = buildPlan({ today: '2026-12-02', semester: sem({ bufferPercent: 10 }), defaults: { maxCourseHoursPerDay: 5 }, courses });
  for (const c of courses) {
    const reading = tasks.filter((t) => t.courseId === c.id && t.kind === 'reading').sort((x, y) => x.pageFrom - y.pageFrom);
    reading.slice(0, -1).forEach((t) => assert.ok(t.minutes >= 45, `${c.short} ${t.pageFrom}-${t.pageTo}: ${t.minutes} min`));
    // still covers every page exactly once
    assert.equal(reading[0].pageFrom, c.myPage + 1);
    for (let i = 1; i < reading.length; i++) assert.equal(reading[i].pageFrom, reading[i - 1].pageTo + 1);
    assert.equal(reading.at(-1).pageTo, c.frontier);
  }
});

test('a short tail is merged into the previous reading block', () => {
  const items = workItems(course({ myPage: 0, frontier: 25 }), { today: '2026-12-01', semester: sem(), kept: [] });
  assert.deepEqual(items.map((i) => [i.pageFrom, i.pageTo]), [[1, 12], [13, 25]]);
});

test('expected sheets are released before the end of the semester at the latest', () => {
  const sheets = [{ number: 1, released: true, releasedAt: '2026-12-01', done: false }, { number: 9, released: false, done: false }];
  assert.equal(sheetReleaseDates(sheets, { today: '2026-12-02', endDate: '2026-12-23' }).get(9), '2026-12-16');
});
