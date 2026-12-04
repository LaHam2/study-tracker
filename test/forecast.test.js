import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recentPace, studyDays, finishAtPace, planLine, forecast } from '../lib/forecast.js';

const today = '2026-12-10'; // Thursday

test('recent pace: last 7 full days, today excluded', () => {
  const m = new Map([['2026-12-10', 600], ['2026-12-09', 120], ['2026-12-03', 300], ['2026-12-02', 999]]);
  assert.equal(recentPace(m, today), (120 + 300) / 60 / 7);
});

test('study days skip days off', () => {
  assert.equal(studyDays('2026-12-10', '2026-12-16', [0, 6]), 5);
  assert.equal(studyDays('2026-12-10', '2026-12-16', [0, 6], ['2026-12-11']), 4);
  assert.equal(studyDays('2026-12-10', '2026-12-01'), 0);
});

test('finish at pace', () => {
  assert.equal(finishAtPace(10, 2, today), '2026-12-15');
  assert.equal(finishAtPace(0, 0, today), today);
  assert.equal(finishAtPace(5, 0, today), null);
});

test('plan line burns down by planned minutes per day', () => {
  const line = planLine(5, [{ date: '2026-12-10', minutes: 120 }, { date: '2026-12-12', minutes: 180 }, { date: '2026-12-09', minutes: 600 }], today);
  assert.deepEqual(line, [{ date: '2026-12-09', left: 5 }, { date: '2026-12-10', left: 3 }, { date: '2026-12-12', left: 0 }]);
});

test('forecast: needed per study day and behind flag', () => {
  const f = forecast({ today, hoursLeft: 20, minutesByDate: new Map([['2026-12-09', 60]]), target: '2026-12-16',
    weeklyOff: [0, 6], daysOff: [], planned: [{ date: today, minutes: 1200 }] });
  assert.equal(f.neededPerStudyDay, 4);
  assert.equal(f.planFinish, today);
  assert.equal(f.behind, true);
  assert.equal(f.finishAtPace, '2027-04-29'); // 20 h at 1 h/week = 140 days after 10 Dec
});
