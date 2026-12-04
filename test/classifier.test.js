import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, pairSheets, isIgnored, extOf, normalizeName } from '../lib/classifier.js';
import { DEFAULT_IGNORE } from '../lib/config.js';

const c = (name, role = 'extra', rel = name) => classify({ name, rel, role });

test('sheet numbers from many naming styles', () => {
  const cases = {
    'sheet-08.pdf': 8, 'Sheet03.pdf': 3, 'ex04.pdf': 4, 'serie01.pdf': 1, 'Série 7.pdf': 7, 'assignment2.pdf': 2,
    'Problem_set_1.pdf': 1, 'Blatt 3.pdf': 3, 'Übung 5.pdf': 5, 'Uebungsblatt_10.pdf': 10, 'hw2.pdf': 2,
    'Exercise Sheet 11.pdf': 11, 'exercises_12.pdf': 12, 'Serie_02_Analysis.pdf': 2, 'TD3.pdf': 3,
    'Analysis I - Blatt Nr. 6.pdf': 6, 'PS 09.pdf': 9, 'Feuille 4.pdf': 4,
  };
  for (const [name, n] of Object.entries(cases)) {
    assert.deepEqual(c(name), { kind: 'sheet', number: n }, name);
  }
});

test('solutions', () => {
  const cases = { 'sol01.pdf': 1, 'Lösung 4.pdf': 4, 'Loesung_4.pdf': 4, 'serie3_solution.pdf': 3,
    'Musterlösung Blatt 7.pdf': 7, 'sheet05-sol.pdf': 5, 'Corrigé série 2.pdf': 2, 'solutions_ex_9.pdf': 9 };
  for (const [name, n] of Object.entries(cases)) {
    assert.deepEqual(c(name), { kind: 'solution', number: n }, name);
  }
  assert.deepEqual(c('03.pdf', 'sheets', 'Solutions/03.pdf'), { kind: 'solution', number: 3 });
});

test('bare numbers in the sheets folder are sheets', () => {
  assert.deepEqual(c('03.pdf', 'sheets'), { kind: 'sheet', number: 3 });
  assert.deepEqual(c('03.pdf', 'extra'), { kind: 'other', number: null });
});

test('all sheets in one PDF', () => {
  assert.equal(c('All sheets.pdf').kind, 'sheets_all');
  assert.equal(c('Exercises.pdf').kind, 'sheets_all');
  assert.equal(c('Übungen.pdf').kind, 'sheets_all');
});

test('exams, slides, books, papers, notes, code', () => {
  assert.equal(c('Klausur 2023.pdf').kind, 'exam');
  assert.equal(c('Exam_2022_solutions.pdf').kind, 'exam_solution');
  assert.equal(c('midterm.pdf').kind, 'exam');
  assert.equal(c('2021.pdf', 'extra', 'Old exams/2021.pdf').kind, 'exam');
  assert.deepEqual(c('Lecture 7.pdf'), { kind: 'slides', number: 7 });
  assert.deepEqual(c('lec03.pdf'), { kind: 'slides', number: 3 });
  assert.deepEqual(c('VL5.pdf'), { kind: 'slides', number: 5 });
  assert.equal(c('slides_week1.pdf').kind, 'slides');
  assert.equal(c('Rudin - Principles (textbook).pdf').kind, 'book');
  assert.equal(c('2301.12345v2.pdf').kind, 'paper');
  assert.equal(c('my notes.pdf').kind, 'notes');
  assert.equal(c('serie3.tex').kind, 'notes');
  assert.equal(c('serie3.tex').number, 3);
  assert.equal(c('main.py').kind, 'code');
  assert.equal(c('photo.png').kind, 'other');
  assert.equal(c('Skript.pdf').kind, 'script');
});

test('the chosen lecture-notes PDF is always the script', () => {
  assert.deepEqual(c('whatever 3.pdf', 'script'), { kind: 'script', number: null });
});

test('exam is not mistaken for an exercise sheet', () => {
  assert.equal(c('exam1.pdf').kind, 'exam');
  assert.equal(c('example.pdf').kind, 'other');
});

test('pairSheets pairs and flags duplicates', () => {
  const files = [
    { path: 'a', kind: 'sheet', number: 1 }, { path: 'b', kind: 'solution', number: 1 },
    { path: 'c', kind: 'sheet', number: 2 }, { path: 'd', kind: 'sheet', number: 2 },
    { path: 'e', kind: 'script', number: null },
  ];
  assert.deepEqual(pairSheets(files), [
    { number: 1, sheets: ['a'], solutions: ['b'], duplicate: false },
    { number: 2, sheets: ['c', 'd'], solutions: [], duplicate: true },
  ]);
});

test('ignore rules', () => {
  assert.ok(isIgnored('.DS_Store', false, DEFAULT_IGNORE));
  assert.ok(isIgnored('main.synctex.gz', false, DEFAULT_IGNORE));
  assert.ok(isIgnored('main.aux', false, DEFAULT_IGNORE));
  assert.ok(isIgnored('_study-tracker', true, DEFAULT_IGNORE));
  assert.ok(isIgnored('~$draft.docx', false, DEFAULT_IGNORE));
  assert.ok(isIgnored('node_modules', true, DEFAULT_IGNORE));
  assert.ok(!isIgnored('Blatt 1.pdf', false, DEFAULT_IGNORE));
  assert.ok(!isIgnored('build.pdf', false, DEFAULT_IGNORE));
});

test('helpers', () => {
  assert.equal(extOf('x.synctex.gz'), '.synctex.gz');
  assert.equal(extOf('A.PDF'), '.pdf');
  assert.equal(normalizeName('Übung Lösung'), 'ubung losung');
});

test('exercise notebooks count as sheets and solutions', () => {
  assert.deepEqual(c('Tutorial 03 - PINN Training.ipynb', 'sheets', 'Semaine 03 - PINNs/Tutorial 03 - PINN Training.ipynb'), { kind: 'sheet', number: 3 });
  assert.deepEqual(c('Tutorial 07 - Vision Transformer (Solution).ipynb', 'sheets'), { kind: 'solution', number: 7 });
  assert.deepEqual(c('Tutorial_1_(Exercises)_Function_Approximation_with_Pytorch.ipynb'), { kind: 'sheet', number: 1 });
  assert.equal(c('heat.ipynb', 'sheets', 'Semaine 10 - X/TensorMesh notebooks (GitHub)/heat.ipynb').kind, 'code');
});
