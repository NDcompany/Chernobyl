import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PermissionRequest, Session, Snapshot } from '@chernobyl/protocol';
import { waitingCount } from './alerts.ts';
import { secretName, serviceLine } from './computers.ts';

test('an id becomes a valid keystore key and two ids never share one', () => {
  assert.equal(secretName('0123456789abcdef'), '0123456789abcdef');
  for (const id of ['a b', 'a/b', 'a_b', 'pc.é', '😀']) assert.match(secretName(id), /^[A-Za-z0-9_-]+$/);
  assert.notEqual(secretName('a_20_b'), secretName('a b'));
});

test('the ongoing notification names every computer', () => {
  assert.equal(serviceLine([{ name: 'A', up: true }]), 'Connected to A');
  assert.equal(serviceLine([{ name: 'A', up: false }]), 'Connecting to A…');
  assert.equal(
    serviceLine([{ name: 'A', up: true }, { name: 'B', up: true }, { name: 'C', up: false }]),
    'Connected to A and B. Connecting to C…',
  );
  assert.equal(serviceLine([]), '');
});

test('only requests the person must answer are counted', () => {
  const p = (id: string, sessionId: string, status = 'pending') =>
    ({ id, sessionId, status, supportedDecisions: ['approve-once', 'reject'] }) as unknown as PermissionRequest;
  const s: Snapshot = {
    hosts: [],
    agents: [],
    activity: [],
    sessions: [{ id: 's1' }, { id: 's2', autoApprove: true }] as unknown as Session[],
    permissions: [p('1', 's1'), p('2', 's1', 'approved'), p('3', 's2')],
  };
  assert.equal(waitingCount(s), 1);
});
