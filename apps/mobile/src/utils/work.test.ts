import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { WorkAgent, WorkStatus } from '@chernobyl/protocol';
import { agentTree, cronWords, hookFrom, hookWhen, took, workBadge, workingLine } from './work.ts';

const agent = (id: string, startedAt: number, parentId?: string, status: WorkStatus = 'done'): WorkAgent => ({
  id,
  kind: 'Explore',
  title: id,
  status,
  startedAt,
  ...(parentId ? { parentId } : {}),
});

test('agentTree: children under their parent, the family at work first, then the newest', () => {
  const rows = agentTree([
    agent('new', 9),
    agent('p', 1),
    agent('c1', 2, 'p'),
    agent('c2', 3, 'p', 'running'),
    agent('g', 4, 'c2'),
    agent('lost', 5, 'not-sent'),
  ]);
  assert.deepEqual(
    rows.map((r) => `${r.depth}${r.agent.id}`),
    ['0p', '1c2', '2g', '1c1', '0new', '0lost'],
  );
  // parents that name each other: shown once each, no endless loop
  const loop = agentTree([agent('a', 1, 'b'), agent('b', 2, 'a'), agent('self', 3, 'self')]);
  assert.deepEqual(loop.map((r) => r.agent.id).sort(), ['a', 'b', 'self']);
});

test('workingLine says only what runs', () => {
  const task = (status: WorkStatus) => ({ id: 't', kind: 'command' as const, title: 't', status, startedAt: 1 });
  assert.equal(workingLine(undefined), undefined);
  assert.equal(workingLine({ agents: [agent('a', 1)], tasks: [task('ended')] }), undefined);
  assert.equal(workingLine({ agents: [], tasks: [task('running')] }), '1 task working');
  assert.equal(
    workingLine({ agents: [agent('a', 1, undefined, 'running'), agent('b', 1, undefined, 'running')], tasks: [task('running')] }),
    '2 sub-agents and 1 task working',
  );
});

test('cronWords: common timetables in words, the rest as written', () => {
  for (const [cron, words] of [
    ['*/5 * * * *', 'Every 5 minutes'],
    ['*/7 * * * *', 'Timetable */7 * * * *'], // not even over the hour
    ['54 */3 * * *', 'Every 3 hours at :54'],
    ['23 * * * *', 'Every hour at :23'],
    ['13,38 * * * *', 'Every hour at :13 and :38'],
    ['44 4,10 * * *', 'Every day at 04:44 and 10:44'],
    ['0 9 * * 1-5', 'Monday to Friday at 09:00'],
    ['0 9 * * 1,7', 'Every Monday and Sunday at 09:00'],
    ['23 9 26 12 *', '26 Dec at 09:23'],
    ['0 9 1 * 1', 'Timetable 0 9 1 * 1'],
    ['99 9 * * *', 'Timetable 99 9 * * *'],
    ['x', 'Timetable x'],
  ] as const) {
    assert.equal(cronWords(cron), words, cron);
  }
});

test('took, badges and hook words', () => {
  assert.deepEqual([400, 59_000, 60_000, 3_600_000, 4_320_000, 200_000_000].map(took), ['0 s', '59 s', '1 min', '1 h', '1 h 12 min', '2 days']);
  assert.equal(workBadge('running').tone, 'live');
  assert.equal(workBadge('ended').label, 'Ended');
  assert.equal(hookWhen('Stop'), 'When it finishes an answer');
  assert.equal(hookWhen('SomethingNew'), 'SomethingNew');
  assert.equal(hookFrom('user'), 'Your own');
  assert.equal(hookFrom('claude-seo'), 'claude-seo');
});
