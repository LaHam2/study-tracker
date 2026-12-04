import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { AccessVerifier, checkClaims } from '../lib/access.js';

const team = 'team.cloudflareaccess.com';
const aud = 'aud123';
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' };
const fakeFetch = async () => ({ ok: true, json: async () => ({ keys: [jwk] }) });

function sign(payload, { key = privateKey, kid = 'k1', alg = 'RS256' } = {}) {
  const h = Buffer.from(JSON.stringify({ alg, kid })).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const s = crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), key).toString('base64url');
  return `${h}.${p}.${s}`;
}
const now = () => Math.floor(Date.now() / 1000);
const good = () => ({ aud: [aud], iss: `https://${team}`, exp: now() + 600, email: 'me@example.com' });

test('accepts a valid token', async () => {
  const v = new AccessVerifier({ teamDomain: team, aud }, fakeFetch);
  assert.equal((await v.verify(sign(good()))).email, 'me@example.com');
});

test('rejects bad tokens', async () => {
  const v = new AccessVerifier({ teamDomain: team, aud }, fakeFetch);
  await assert.rejects(v.verify(undefined));
  await assert.rejects(v.verify('a.b'));
  await assert.rejects(v.verify(sign(good(), { key: other.privateKey })), /bad signature/);
  await assert.rejects(v.verify(sign(good(), { kid: 'nope' })), /unknown key/);
  await assert.rejects(v.verify(sign(good(), { alg: 'none' })), /algorithm/);
  await assert.rejects(v.verify(sign({ ...good(), aud: ['other'] })), /audience/);
  await assert.rejects(v.verify(sign({ ...good(), iss: 'https://evil.cloudflareaccess.com' })), /issuer/);
  await assert.rejects(v.verify(sign({ ...good(), exp: now() - 3600 })), /expired/);
  const t = sign(good()).split('.');
  t[1] = Buffer.from(JSON.stringify({ ...good(), email: 'evil@x.com' })).toString('base64url');
  await assert.rejects(v.verify(t.join('.')), /bad signature/);
});

test('checkClaims', () => {
  const o = { aud, issuer: `https://${team}`, now: 1000 };
  assert.equal(checkClaims({ aud, iss: o.issuer, exp: 2000 }, o), null);
  assert.equal(checkClaims({ aud, iss: o.issuer, exp: 2000, nbf: 5000 }, o), 'not yet valid');
});
