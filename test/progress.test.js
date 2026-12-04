import { test } from 'node:test';
import assert from 'node:assert/strict';
import { courseSummary, daysBetween } from '../lib/progress.js';

const defaults = { pagesPerHour: 6 };
const base = {
  id: 'c', scriptPath: '/s.pdf', expectedSheets: 4, hoursPerSheet: 3, lecturesRunning: true,
  pagesPerHour: null, examDate: '2027-02-10',
};
const files = [
  { path: '/s.pdf', kind: 'script', number: null, pages: 200 },
  { path: '/1.pdf', kind: 'sheet', number: 1 },
  { path: '/1s.pdf', kind: 'solution', number: 1 },
  { path: '/2.pdf', kind: 'sheet', number: 2 },
];

test('reading and sheet hours', () => {
  const s = courseSummary({ course: base, defaults, files, progress: { my_page: 40, frontier: 70 },
    sheetsDone: new Set([1]), today: '2027-02-01' });
  assert.equal(s.readingPagesLeft, 30);
  assert.equal(s.readingHours, 5);
  assert.equal(s.sheetsReleased, 2);
  assert.equal(s.sheetsDone, 1);
  assert.equal(s.sheetsExpected, 4);
  assert.equal(s.sheetHours, 9);
  assert.equal(s.hoursLeft, 14);
  assert.equal(s.examInDays, 9);
  assert.equal(s.sheets[0].solutionPath, '/1s.pdf');
  assert.equal(s.sheets[3].released, false);
});

test('frontier defaults: end of script when lectures are over, unknown otherwise', () => {
  const over = courseSummary({ course: { ...base, lecturesRunning: false }, defaults, files,
    progress: { my_page: 50, frontier: null }, sheetsDone: new Set(), today: '2027-01-01' });
  assert.equal(over.frontier, 200);
  assert.equal(over.frontierSource, 'end');
  assert.equal(over.readingPagesLeft, 150);
  const running = courseSummary({ course: base, defaults, files, progress: null, sheetsDone: new Set(), today: '2027-01-01' });
  assert.equal(running.frontier, null);
  assert.equal(running.readingHours, 0);
});

test('pages per hour: course override > measured > default', () => {
  const p = { my_page: 0, frontier: 12 };
  assert.equal(courseSummary({ course: base, defaults, files, progress: p, sheetsDone: new Set(), today: '2027-01-01' }).readingHours, 2);
  assert.equal(courseSummary({ course: base, defaults, files, progress: p, sheetsDone: new Set(), measuredPagesPerHour: 12, today: '2027-01-01' }).readingHours, 1);
  assert.equal(courseSummary({ course: { ...base, pagesPerHour: 4 }, defaults, files, progress: p, sheetsDone: new Set(), measuredPagesPerHour: 12, today: '2027-01-01' }).readingHours, 3);
});

test('sheets beyond the expected count still show up', () => {
  const s = courseSummary({ course: { ...base, expectedSheets: 1 }, defaults, files, progress: null, sheetsDone: new Set(), today: '2027-01-01' });
  assert.equal(s.sheetsExpected, 2);
});

test('daysBetween', () => {
  assert.equal(daysBetween('2026-12-31', '2027-01-02'), 2);
  assert.equal(daysBetween('2027-03-30', '2027-03-27'), -3);
});
