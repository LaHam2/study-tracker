import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTimer, pauseTimer, resumeTimer, timerTotals, stopTimer, measuredPagesPerHour } from '../lib/timer.js';

const MIN = 60000;

test('study time excludes pauses', () => {
  let s = startTimer({ courseId: 'c', activity: 'reading' }, 0);
  s = pauseTimer(s, 25 * MIN);
  assert.deepEqual(timerTotals(s, 30 * MIN), { studyMs: 25 * MIN, breakMs: 5 * MIN, running: false });
  s = resumeTimer(s, 35 * MIN);
  assert.deepEqual(timerTotals(s, 50 * MIN), { studyMs: 40 * MIN, breakMs: 10 * MIN, running: true });
  const r = stopTimer(s, 60 * MIN);
  assert.equal(r.studyMinutes, 50);
  assert.equal(r.breakMinutes, 10);
});

test('pause / resume are idempotent', () => {
  let s = startTimer({}, 0);
  s = resumeTimer(s, 5 * MIN); // already running
  assert.equal(timerTotals(s, 10 * MIN).studyMs, 10 * MIN);
  s = pauseTimer(pauseTimer(s, 10 * MIN), 20 * MIN);
  assert.equal(timerTotals(s, 30 * MIN).studyMs, 10 * MIN);
  assert.equal(timerTotals(s, 30 * MIN).breakMs, 20 * MIN);
});

test('unknown activity falls back to reading', () => {
  assert.equal(startTimer({ activity: 'nap' }, 0).activity, 'reading');
});

test('measured pages per hour', () => {
  assert.equal(measuredPagesPerHour([]), null);
  assert.equal(measuredPagesPerHour([{ activity: 'reading', page_from: 10, page_to: 20, minutes: 20 }]), null); // < 30 min
  assert.equal(measuredPagesPerHour([
    { activity: 'reading', page_from: 10, page_to: 22, minutes: 60 },
    { activity: 'reading', page_from: 22, page_to: 30, minutes: 60 },
    { activity: 'sheet', page_from: 0, page_to: 100, minutes: 60 },
  ]), 10);
});
