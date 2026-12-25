import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PermissionRequest, Session, Snapshot } from '@chernobyl/protocol';
import { answeredMeanwhile, answersItself, justFinished, missedRequests, outcomeWord, answerWord } from './alerts.ts';

const session = (status: Session['status'], extra: Partial<Session> = {}) => ({ id: 's', status, ...extra }) as Session;
const request = (extra: Partial<PermissionRequest> = {}) =>
  ({ id: 'p', status: 'pending', supportedDecisions: ['approve-once', 'reject'], ...extra }) as PermissionRequest;

test('only a turn that ended by itself is finished', () => {
  assert.equal(justFinished(session('running'), session('idle')), true);
  assert.equal(justFinished(session('waiting'), session('completed')), true);
  assert.equal(justFinished(session('running'), session('interrupted')), false);
  assert.equal(justFinished(session('idle'), session('idle')), false);
  assert.equal(justFinished(undefined, session('idle')), false);
});

test('requests from while the phone was away', () => {
  const snap = (permissions: PermissionRequest[]) => ({ permissions }) as Snapshot;
  const after = snap([request(), request({ id: 'new' }), request({ id: 'old', status: 'approved' })]);
  assert.deepEqual(missedRequests(snap([request()]), after).map((p) => p.id), ['new']);
  assert.deepEqual(missedRequests(undefined, after).map((p) => p.id), ['p', 'new']);
});

test('requests answered while the phone was away lose their alert', () => {
  const snap = (permissions: PermissionRequest[]) => ({ permissions }) as Snapshot;
  const before = snap([request(), request({ id: 'answered' }), request({ id: 'gone' }), request({ id: 'old', status: 'approved' })]);
  const after = snap([request(), request({ id: 'answered', status: 'approved' })]);
  assert.deepEqual(answeredMeanwhile(before, after).map((p) => p.id), ['answered', 'gone']);
  assert.deepEqual(answeredMeanwhile(undefined, after), []);
});

test('approve everything stays quiet only when the computer can answer', () => {
  const on = session('running', { autoApprove: true });
  assert.equal(answersItself(request(), on), true);
  assert.equal(answersItself(request(), session('running')), false);
  assert.equal(answersItself(request({ supportedDecisions: ['reject'] }), on), false);
  assert.equal(answersItself(request({ detail: { kind: 'plan', plan: '' } }), on), false);
});

test('an expired request never reads as allowed', () => {
  assert.deepEqual(
    ['approve-once', 'approve-session', 'approved', 'reject', 'rejected', 'expired', 'cancelled'].map(outcomeWord),
    ['Allowed', 'Allowed', 'Allowed', 'Denied', 'Denied', 'Not answered here', 'Not answered here'],
  );
});

test('answerWord: says what was done, not that something was', () => {
  assert.equal(answerWord('approve-once'), 'Allowed once');
  assert.equal(answerWord('approve-session', 'shell'), 'Allowed for this session');
  assert.equal(answerWord('reject', 'shell'), 'Denied');
  assert.equal(answerWord('approve-once', 'question'), 'Answer sent');
  assert.equal(answerWord('reject', 'plan'), 'Plan sent back');
});
