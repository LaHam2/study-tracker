import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { AppLock, COOKIE } from '../lib/applock.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'applock-'));
const hashOf = (t) => crypto.createHash('sha256').update(t).digest('hex');
const TOKEN = 'x'.repeat(20) + 'secret-token-for-tests-0123456789';

test('disabled without hash file', () => {
  const lock = new AppLock(path.join(tmp(), 'none.sha256'));
  assert.equal(lock.enabled, false);
  assert.equal(lock.checkToken(TOKEN), false);
});

test('token check, sessions and expiry', () => {
  const file = path.join(tmp(), 'h.sha256');
  fs.writeFileSync(file, hashOf(TOKEN) + '\n');
  let now = 1000;
  const lock = new AppLock(file, { now: () => now });
  assert.equal(lock.enabled, true);
  assert.equal(lock.checkToken(TOKEN), true);
  assert.equal(lock.checkToken(TOKEN + 'x'), false);
  assert.equal(lock.checkToken('short'), false);
  assert.equal(lock.checkToken(undefined), false);
  const id = lock.createSession();
  assert.equal(lock.sessionFrom(`a=b; ${COOKIE}=${id}`), id);
  assert.equal(lock.sessionFrom(`${COOKIE}=nope-nope-nope-nope-nope`), null);
  assert.equal(lock.sessionFrom(undefined), null);
  now += 13 * 3600 * 1000;
  assert.equal(lock.sessionFrom(`${COOKIE}=${id}`), null);
  const id2 = lock.createSession();
  assert.equal(lock.endSession(id2), true);
  assert.equal(lock.sessionFrom(`${COOKIE}=${id2}`), null);
});

test('broken hash file locks instead of opening; rotation clears sessions', () => {
  const file = path.join(tmp(), 'h.sha256');
  fs.writeFileSync(file, 'garbage');
  const lock = new AppLock(file);
  assert.equal(lock.enabled, true);
  assert.equal(lock.checkToken(TOKEN), false);
  fs.writeFileSync(file, hashOf(TOKEN));
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  assert.equal(lock.checkToken(TOKEN), true);
  const id = lock.createSession();
  fs.writeFileSync(file, hashOf('another-token-another-token-another-token'));
  fs.utimesSync(file, new Date(), new Date(Date.now() + 10000));
  assert.equal(lock.checkToken(TOKEN), false);
  assert.equal(lock.sessionFrom(`${COOKIE}=${id}`), null);
});
