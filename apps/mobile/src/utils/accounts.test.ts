import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitTone, percentLeft, resetText, tightest } from './accounts.ts';

test('what is left stays between 0 and 100', () => {
  assert.equal(percentLeft({ usedPercent: 26.4 }), 74);
  assert.equal(percentLeft({ usedPercent: 130 }), 0);
  assert.equal(percentLeft({ usedPercent: -1 }), 100);
  assert.deepEqual([50, 20, 5, 0].map(limitTone), ['neutral', 'warning', 'error', 'error']);
});

test('when a limit is full again', () => {
  const now = new Date(2026, 11, 25, 10, 0).getTime();
  const at = (min: number) => resetText(now + min * 60_000, now);
  assert.equal(resetText(undefined, now), '');
  assert.equal(at(-3), 'Full again now');
  assert.equal(at(12), 'Full again in 12 min');
  assert.equal(at(130), 'Full again in 2 h 10 min');
  assert.equal(at(120), 'Full again in 2 h');
  assert.equal(at(4 * 24 * 60 + 151), 'Full again Tue 12:31');
  assert.equal(at(20 * 24 * 60), 'Full again 14 Jan');
});

test('the limit that runs out first', () => {
  const a = { label: '5 hours', usedPercent: 10 };
  const b = { label: '7 days', usedPercent: 80 };
  assert.equal(tightest([a, b]), b);
  assert.equal(tightest([]), undefined);
});
