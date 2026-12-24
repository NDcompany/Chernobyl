import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinSpeech, localSpeech, speechProblem } from './speech.ts';

test('what is said goes after what is there', () => {
  assert.equal(joinSpeech('', ' fix the header '), 'Fix the header');
  assert.equal(joinSpeech('Fix it', 'and push'), 'Fix it and push');
  assert.equal(joinSpeech('Fix it\n', 'and push'), 'Fix it\nand push');
  assert.equal(joinSpeech('Fix it', '  '), 'Fix it');
});

test('the voice stays on the phone only when that language is installed', () => {
  assert.equal(localSpeech(['en_IN', 'hi-IN'], 'en-in'), true);
  assert.equal(localSpeech(['en-US'], 'en-IN'), false);
  assert.equal(localSpeech([], 'en-IN'), false);
});

test('stopping is not a problem, the rest says what to do', () => {
  assert.equal(speechProblem('aborted'), undefined);
  assert.match(speechProblem('no-speech') ?? '', /Try again/);
  assert.match(speechProblem('anything-new') ?? '', /Try again/);
});
