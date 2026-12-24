import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACHIEVEMENTS, NO_STATS, RANKS, count, rankOf, type Did, type Stats } from './achievements.ts';

const day = (d: number, h = 12) => new Date(2026, 11, d, h);
const run = (steps: [Did, Date][], from: Stats = NO_STATS) =>
  steps.reduce((s, [did, at]) => count(s, did, at).stats, from);

test('an achievement is earned once', () => {
  const first = count(NO_STATS, { type: 'prompt', kind: 'codex' }, day(25));
  assert.deepEqual(first.earned.map((a) => a.id), ['words']);
  assert.equal(NO_STATS.prompts, 0);
  assert.deepEqual(count(first.stats, { type: 'prompt', kind: 'codex' }, day(25)).earned, []);
});

test('days in a row, also over a month end, and a gap starts again', () => {
  const p: Did = { type: 'prompt' };
  let s = run([[p, day(30)], [p, day(31)], [p, day(32)]]);
  assert.equal(s.streak, 3);
  assert.ok('run3' in s.earned);
  s = run([[p, day(32, 20)], [p, day(35)]], s);
  assert.deepEqual([s.streak, s.bestStreak, s.days], [1, 3, 4]);
});

test('allowing and denying are worth the same', () => {
  const base = run([[{ type: 'answer', denied: true }, day(25)]]);
  const yes = run([[{ type: 'answer', denied: false }, day(25)]], base);
  const no = run([[{ type: 'answer', denied: true }, day(25)]], base);
  assert.equal(rankOf(yes).points, rankOf(no).points);
});

test('ranks go up with use and stop at the top', () => {
  assert.deepEqual([rankOf(NO_STATS).name, rankOf(NO_STATS).progress], ['Newcomer', 0]);
  const some = rankOf({ ...NO_STATS, prompts: 40 });
  assert.equal(some.name, 'Operator');
  assert.deepEqual(some.next, { name: 'Dispatcher', missing: 170 });
  const top = rankOf({ ...NO_STATS, prompts: 9000 });
  assert.deepEqual([top.name, top.level, top.next, top.progress], ['Legend', RANKS.length, undefined, 100]);
});

test('night, crew and unique ids', () => {
  const s = run([
    [{ type: 'prompt', kind: 'a' }, day(25, 2)],
    [{ type: 'session', kind: 'b' }, day(25)],
    [{ type: 'prompt', kind: 'c' }, day(25)],
  ]);
  assert.ok('night' in s.earned && 'crew' in s.earned);
  assert.equal(new Set(ACHIEVEMENTS.map((a) => a.id)).size, ACHIEVEMENTS.length);
});
