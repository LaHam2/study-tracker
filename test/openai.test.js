import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildInput, contextBlock, requestBody, costUsd, createSseParser, interpretEvent, describeHttpError, KeyStore } from '../lib/openai.js';

test('history becomes Responses API input, with course excerpts on user turns', () => {
  const input = buildInput([
    { role: 'user', content: 'Explique ça', context: { type: 'selection', text: 'Soit X une v.a.', file: 'notes.pdf', page: 12 } },
    { role: 'assistant', content: 'Bien sûr…' },
    { role: 'user', content: 'Et la suite ?' },
  ]);
  assert.equal(input.length, 3);
  assert.equal(input[0].role, 'user');
  assert.equal(input[0].content[0].type, 'input_text');
  assert.match(input[0].content[0].text, /Passage sélectionné — notes\.pdf, p\. 12/);
  assert.match(input[0].content[0].text, /Explique ça$/);
  assert.deepEqual(input[1], { role: 'assistant', content: 'Bien sûr…' });
});

test('very long histories keep the most recent turns and start with a user turn', () => {
  const big = 'x'.repeat(50000);
  const msgs = [];
  for (let i = 0; i < 6; i++) msgs.push({ role: 'user', content: big }, { role: 'assistant', content: big });
  msgs.push({ role: 'user', content: 'dernière question' });
  const input = buildInput(msgs);
  assert.ok(input.length < msgs.length);
  assert.equal(input[0].role, 'user');
  assert.match(input.at(-1).content[0].text, /dernière question/);
});

test('contextBlock is empty without text and truncates long excerpts', () => {
  assert.equal(contextBlock(null), '');
  assert.ok(contextBlock({ type: 'page', text: 'y'.repeat(100000) }).length < 25000);
});

test('request body: streamed, not stored by OpenAI, reasoning only when set', () => {
  assert.deepEqual(requestBody({ model: 'm', instructions: 'i', input: [] }), { model: 'm', instructions: 'i', input: [], stream: true, store: false });
  assert.deepEqual(requestBody({ model: 'm', instructions: 'i', input: [], reasoningEffort: 'low' }).reasoning, { effort: 'low' });
});

test('cost estimate', () => {
  assert.equal(costUsd('gpt-6.2-sol', { input_tokens: 1e6, output_tokens: 1e6 }), 12);
  assert.equal(costUsd('unknown', { input_tokens: 1 }), null);
  assert.equal(costUsd('x', { input_tokens: 2e6, output_tokens: 0 }, { x: { input: 1, output: 1 } }), 2);
});

test('SSE parser handles events split across chunks', () => {
  const p = createSseParser();
  assert.deepEqual(p('event: response.output_text.delta\ndata: {"type":"response.output_text.delta","del'), []);
  const evs = p('ta":"Bon"}\n\nevent: response.completed\ndata: {"type":"response.completed","response":{"usage":{"input_tokens":5,"output_tokens":2}}}\n\n');
  assert.equal(evs.length, 2);
  assert.deepEqual(interpretEvent(evs[0]), { kind: 'delta', text: 'Bon' });
  assert.deepEqual(interpretEvent(evs[1]).usage, { input_tokens: 5, output_tokens: 2 });
  assert.equal(interpretEvent({ event: 'error', data: '{"type":"error","message":"boom"}' }).message, 'boom');
  assert.equal(interpretEvent({ event: 'x', data: 'not json' }), null);
});

test('HTTP errors become readable messages', () => {
  assert.match(describeHttpError(401, '{}'), /Clé API refusée/);
  assert.match(describeHttpError(429, '{"error":{"code":"insufficient_quota"}}'), /crédits/);
  assert.match(describeHttpError(500, '{"error":{"message":"oops"}}'), /oops/);
});

test('key store: file with 600 permissions, never exposes the key', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-key-'));
  const ks = new KeyStore(dir);
  const saved = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    assert.equal(ks.describe().hasKey, false);
    assert.throws(() => ks.set('not-a-key'));
    ks.set('sk-test_1234567890abcdefWXYZ');
    assert.equal(fs.statSync(ks.file).mode & 0o777, 0o600);
    assert.deepEqual(ks.describe(), { hasKey: true, hint: '…WXYZ', fromEnv: false });
    ks.clear();
    assert.equal(ks.get(), null);
  } finally {
    if (saved) process.env.OPENAI_API_KEY = saved;
  }
});
