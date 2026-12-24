import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOnion, throughPort } from './onion.ts';

const KEY = 'a2'.repeat(28);
const fake = () => {
  const s = { sent: [] as string[], closed: false, onopen: null, onmessage: null, onclose: null, onerror: null } as any;
  s.send = (d: string) => s.sent.push(d);
  s.close = () => { s.closed = true; };
  return s;
};
const settle = () => new Promise((r) => setTimeout(r, 0));

test('only a whole onion address counts', () => {
  assert.equal(isOnion(`ws://${KEY}.onion?token=x`), true);
  assert.equal(isOnion(`ws://${KEY}.onion.example.com`), false);
  assert.equal(isOnion('wss://example.com'), false);
});

test('dials the local port and keeps the token', async () => {
  const inner = fake();
  let dialled = '';
  let opened = false;
  const s = throughPort(`ws://${KEY}.onion?token=x`, async (a) => (a === `${KEY}.onion` ? 4711 : 0), (u) => ((dialled = u), inner));
  s.onopen = () => { opened = true; };
  await settle();
  assert.equal(dialled, 'ws://127.0.0.1:4711?token=x');
  inner.onopen();
  s.send('hi');
  assert.equal(opened, true);
  assert.deepEqual(inner.sent, ['hi']);
});

test('closed while waiting: never dials', async () => {
  let dials = 0;
  const s = throughPort(`ws://${KEY}.onion`, async () => 1, () => (dials++, fake()));
  s.close();
  await settle();
  assert.equal(dials, 0);
});

test('no port reports a close, so the transport tries again', async () => {
  let closes = 0;
  const s = throughPort(`ws://${KEY}.onion`, async () => { throw new Error('offline'); }, fake);
  s.onclose = () => { closes++; };
  await settle();
  assert.equal(closes, 1);
});
