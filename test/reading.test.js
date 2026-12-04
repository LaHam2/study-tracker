import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTracker, viewPage, setMyPage, openingPage } from '../lib/reading.js';

const S = 1000;

test('reading the next page for 20 s and moving on advances "my page"', () => {
  let t = createTracker(10, 0, 11);
  let r = viewPage(t, 12, 25 * S);
  assert.equal(r.read, 11);
  assert.equal(r.tracker.myPage, 11);
  // and the following page too
  r = viewPage(r.tracker, 13, 50 * S);
  assert.equal(r.read, 12);
});

test('less than 20 s does not count', () => {
  const r = viewPage(createTracker(10, 0, 11), 12, 15 * S);
  assert.equal(r.read, null);
  assert.equal(r.tracker.myPage, 10);
});

test('jumping ahead or going back never changes "my page"', () => {
  let r = viewPage(createTracker(10, 0, 30), 31, 60 * S); // reading far ahead
  assert.equal(r.read, null);
  r = viewPage(createTracker(10, 0, 11), 5, 60 * S); // going back after a long time
  assert.equal(r.read, null);
  assert.equal(r.tracker.myPage, 10);
});

test('staying on the same page keeps the timer running', () => {
  let t = createTracker(10, 0, 11);
  t = viewPage(t, 11, 10 * S).tracker; // re-report same page
  assert.equal(viewPage(t, 12, 21 * S).read, 11);
});

test('helpers', () => {
  assert.equal(setMyPage(createTracker(1, 0), 7).myPage, 7);
  assert.equal(openingPage(40, 100), 41);
  assert.equal(openingPage(100, 100), 100);
  assert.equal(openingPage(0, 10), 1);
});
