import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pairingNotices } from './pairing.ts';

test('a new computer typed or scanned in the app has no warning', () => {
  assert.deepEqual(pairingNotices(null, false), []);
});

test('a computer that is paired already is named', () => {
  assert.deepEqual(pairingNotices('OFFICE-PC', false), ['OFFICE-PC is connected already. This gives it a new key']);
});

test('a link warns about its origin, also for a paired computer', () => {
  assert.equal(pairingNotices(null, true).length, 1);
  assert.match(pairingNotices(null, true)[0]!, /Only continue if you started this yourself/);
  assert.equal(pairingNotices('OFFICE-PC', true).length, 2);
});
