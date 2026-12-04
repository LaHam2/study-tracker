import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, normalizeEntry } from '../lib/credits.js';

const e = (category, credits, extra = {}) => normalizeEntry({ title: `${category} ${credits}`, category, credits, status: 'passed', ...extra });
const find = (reqs, id) => {
  for (const r of reqs) {
    if (r.id === id) return r;
    const c = r.children && find(r.children, id);
    if (c) return c;
  }
  return null;
};
const settings = { programme: 'msc-applied-math', applicationArea: 'Machine Learning' };

test('a complete MSc Applied Mathematics passes every rule (Art. 32)', () => {
  const entries = [
    e('core_applied', 10), e('core_pure', 8), e('elective_applied', 6), e('elective_pure', 4), e('elective_applied', 4),
    e('application_area', 8, { area: 'Machine Learning' }),
    e('semester_paper', 8, { inArea: true }), e('seminar', 4),
    e('gess', 2), e('thesis', 30),
    e('core_applied', 6),
  ];
  const { obtained } = evaluate(entries, settings);
  assert.equal(obtained.counted, 90);
  assert.equal(obtained.complete, true);
});

test('applied minimum, application area and semester paper rules', () => {
  const entries = [
    e('core_pure', 20), e('elective_pure', 10), e('core_applied', 6),
    e('application_area', 8, { area: 'Finance' }),
    e('seminar', 4), e('seminar', 4), e('seminar', 4),
    e('gess', 5), e('thesis', 30),
  ];
  const { obtained: o } = evaluate(entries, settings);
  assert.equal(find(o.requirements, 'ce').ok, true);
  assert.equal(find(o.requirements, 'applied').ok, false); // 6 < 14 applied
  assert.equal(find(o.requirements, 'aa').have, 0); // Finance is not the selected area
  assert.equal(o.notCounted.otherArea, 8);
  assert.equal(find(o.requirements, 'papers').ok, false);
  assert.equal(find(o.requirements, 'paperArea').ok, false);
  assert.equal(o.notCounted.gessExtra, 3);
  assert.equal(o.counted, 36 + 12 + 2 + 30);
  assert.equal(o.complete, false);
});

test('planned courses count only in the projection; failed never; extras never', () => {
  const entries = [
    e('core_applied', 10),
    e('core_applied', 8, { status: 'planned' }),
    e('elective_applied', 6, { status: 'failed' }),
    e('additional', 7), e('outside', 3),
  ];
  const { obtained, projected } = evaluate(entries, settings);
  assert.equal(obtained.counted, 10);
  assert.equal(projected.counted, 18);
  assert.equal(obtained.notCounted.additional, 7);
  assert.equal(obtained.notCounted.outside, 3);
});

test('weighted average uses graded passed courses only', () => {
  const entries = [e('core_applied', 10, { grade: 5.5 }), e('core_pure', 5, { grade: 4 }), e('seminar', 4, { grade: 6 }), e('additional', 7, { grade: 3 })];
  const { obtained } = evaluate(entries, settings);
  assert.equal(obtained.average, 5); // (55 + 20) / 15; the seminar is pass/fail
});

test('MSc Mathematics rules (Art. 31)', () => {
  const entries = [e('core_pure', 14), e('elective_pure', 30), e('seminar', 4), e('semester_paper', 8), e('gess', 2), e('thesis', 30), e('application_area', 8)];
  const { obtained } = evaluate(entries, { programme: 'msc-math' });
  assert.equal(obtained.counted, 88);
  assert.equal(obtained.notCounted.otherArea, 8);
  assert.equal(find(obtained.requirements, 'ce').ok, true);
  assert.equal(find(obtained.requirements, 'total').ok, false);
});

test('entry validation', () => {
  assert.throws(() => normalizeEntry({ title: 'x', category: 'nope', credits: 4 }));
  assert.throws(() => normalizeEntry({ title: '', category: 'gess', credits: 4 }));
  assert.throws(() => normalizeEntry({ title: 'x', category: 'gess', credits: 0 }));
  assert.throws(() => normalizeEntry({ title: 'x', category: 'gess', credits: 3, status: 'passed', grade: 7 }));
  const n = normalizeEntry({ title: 'Paper', category: 'semester_paper', credits: 8, status: 'passed', grade: 5, inArea: true });
  assert.equal(n.grade, null);
  assert.equal(n.inArea, true);
});
