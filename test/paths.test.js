import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveSafe, isInside, configuredRoots } from '../lib/paths.js';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-paths-')));
const sheets = path.join(tmp, 'course', 'sheets');
const outside = path.join(tmp, 'secret');
fs.mkdirSync(sheets, { recursive: true });
fs.mkdirSync(outside);
fs.writeFileSync(path.join(sheets, 'Blatt 1.pdf'), 'x');
fs.writeFileSync(path.join(tmp, 'course', 'script.pdf'), 'x');
fs.writeFileSync(path.join(tmp, 'course', 'other.pdf'), 'x');
fs.writeFileSync(path.join(outside, 'private.txt'), 'x');
fs.symlinkSync(outside, path.join(sheets, 'escape'));

const roots = [
  { root: sheets, isFile: false },
  { root: path.join(tmp, 'course', 'script.pdf'), isFile: true },
];

test('accepts files inside configured roots', async () => {
  assert.equal(await resolveSafe(path.join(sheets, 'Blatt 1.pdf'), roots), path.join(sheets, 'Blatt 1.pdf'));
  assert.equal(await resolveSafe(path.join(tmp, 'course', 'script.pdf'), roots), path.join(tmp, 'course', 'script.pdf'));
});

test('rejects escapes', async () => {
  await assert.rejects(resolveSafe(path.join(sheets, '..', 'other.pdf'), roots));
  await assert.rejects(resolveSafe(path.join(sheets, 'escape', 'private.txt'), roots));
  await assert.rejects(resolveSafe(path.join(sheets, 'Blatt 1.pdf\0'), roots));
  await assert.rejects(resolveSafe('relative/Blatt 1.pdf', roots));
  await assert.rejects(resolveSafe(path.join(outside, 'private.txt'), roots));
  await assert.rejects(resolveSafe(42, roots));
});

test('isInside', () => {
  assert.ok(isInside('/a/b/c', '/a/b'));
  assert.ok(!isInside('/a/bc', '/a/b'));
  assert.ok(!isInside('/a', '/a/b'));
});

test('configuredRoots lists every course location', () => {
  const config = { semesters: [{ id: 's', courses: [{ id: 'c', scriptPath: '/x/s.pdf', sheetsFolder: '/x/sh', extraFolders: ['/x/e'] }] }] };
  assert.deepEqual(configuredRoots(config).map((r) => r.role), ['script', 'sheets', 'extra']);
});
