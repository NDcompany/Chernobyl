/**
 * Unit tests for display formatting helpers. Run with `node --test src/utils/format.test.ts` from apps/mobile.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  deviceName,
  agentKindLabel,
  agentBadge,
  countdown,
  folderName,
  hostBadge,
  initials,
  relativeTime,
  riskBadge,
  sessionBadge,
  transportStatusLabel,
  transportTone, platformName, wrapPath } from './format.ts';

test('relativeTime: sub-minute boundaries and future timestamps', () => {
  const now = 1_000_000;
  // future timestamp clamped to 0 -> 'just now'
  assert.equal(relativeTime(now + 5000, now), 'just now');
  assert.equal(relativeTime(now, now), 'just now');
  assert.equal(relativeTime(now - 44_999, now), 'just now');
  assert.equal(relativeTime(now - 45_000, now), '1 min ago');
  assert.equal(relativeTime(now - 89_999, now), '1 min ago');
  assert.equal(relativeTime(now - 90_000, now), '1 min ago');
  assert.equal(relativeTime(now - 120_000, now), '2 min ago');
});

test('relativeTime: minutes, hours and day boundaries', () => {
  const now = 10_000_000;
  assert.equal(relativeTime(now - 59 * 60_000, now), '59 min ago');
  assert.equal(relativeTime(now - 60 * 60_000, now), '1 h ago');
  assert.equal(relativeTime(now - 23 * 3600_000, now), '23 h ago');
  assert.equal(relativeTime(now - 24 * 3600_000, now), 'yesterday');
  assert.equal(relativeTime(now - 47 * 3600_000, now), 'yesterday');
  assert.equal(relativeTime(now - 48 * 3600_000, now), '2 days ago');
  assert.equal(relativeTime(now - 7 * 86400_000, now), '7 days ago');
});

test('countdown: expired and exact zero', () => {
  const now = 50_000;
  assert.equal(countdown(50_000, now), 'Expired');
  assert.equal(countdown(49_999, now), 'Expired');
  assert.equal(countdown(0, now), 'Expired');
});

test('countdown: sub-minute countdowns format seconds', () => {
  const now = 10_000;
  assert.equal(countdown(now + 1, now), 'Expires in 1 s');
  assert.equal(countdown(now + 999, now), 'Expires in 1 s');
  assert.equal(countdown(now + 1_000, now), 'Expires in 1 s');
  assert.equal(countdown(now + 1_001, now), 'Expires in 2 s');
  assert.equal(countdown(now + 59_000, now), 'Expires in 59 s');
});

test('countdown: minute countdowns pad seconds', () => {
  const now = 10_000;
  assert.equal(countdown(now + 60_000, now), 'Expires in 1:00');
  assert.equal(countdown(now + 65_000, now), 'Expires in 1:05');
  assert.equal(countdown(now + 125_000, now), 'Expires in 2:05');
  assert.equal(countdown(now + 599_000, now), 'Expires in 9:59');
  assert.equal(countdown(now + 86_390_000, now), 'Expires in 23 h');
});

test('transportTone and transportStatusLabel: every state', () => {
  assert.equal(transportTone('connected'), 'success');
  assert.equal(transportTone('connecting'), 'warning');
  assert.equal(transportTone('handshaking'), 'warning');
  assert.equal(transportTone('reconnecting'), 'warning');
  assert.equal(transportTone('denied'), 'error');
  assert.equal(transportTone('offline'), 'neutral');

  assert.equal(transportStatusLabel('connected'), 'Connected');
  assert.equal(transportStatusLabel('connecting'), 'Connecting…');
  assert.equal(transportStatusLabel('handshaking'), 'Connecting…');
  assert.equal(transportStatusLabel('reconnecting'), 'Reconnecting…');
  assert.equal(transportStatusLabel('denied'), 'Not allowed');
  assert.equal(transportStatusLabel('offline'), 'Offline');
});

test('badges: one word each, and none for a session that is just there', () => {
  assert.deepEqual(sessionBadge({ status: 'waiting', livePc: true }), { label: 'Needs you', tone: 'attention' });
  assert.deepEqual(sessionBadge({ status: 'running' }), { label: 'Live', tone: 'live' });
  assert.deepEqual(sessionBadge({ status: 'idle', livePc: true }), { label: 'Live', tone: 'live' });
  assert.equal(sessionBadge({ status: 'interrupted' })?.label, 'Stopped');
  assert.equal(sessionBadge({ status: 'completed' })?.label, 'Done');
  assert.equal(sessionBadge({ status: 'idle' }), null);
  assert.deepEqual(['online', 'idle', 'busy', 'offline'].map((s) => agentBadge(s as 'online').label), ['Ready', 'Ready', 'Live', 'Offline']);
  assert.equal(agentBadge('busy', true).label, 'Needs you');
  assert.deepEqual([riskBadge('low').tone, riskBadge('medium').tone, riskBadge('high').tone], [undefined, 'attention', 'bad']);
});

test('a computer is connected only while this phone is', () => {
  assert.equal(hostBadge('connected', true).label, 'Connected');
  assert.equal(hostBadge('connected', false).label, 'Not connected');
  assert.equal(hostBadge('offline', true).label, 'Not connected');
});

test('folderName: the last part of a Windows or a Unix path', () => {
  assert.deepEqual(['C:\\work\\atlas\\', '/home/me/site', 'atlas', 'C:\\'].map(folderName), ['atlas', 'site', 'atlas', 'C:']);
});

test('agentKindLabel: recognized kinds and custom fallback', () => {
  assert.equal(agentKindLabel('claude-code'), 'Claude Code');
  assert.equal(agentKindLabel('opencode'), 'OpenCode');
  assert.equal(agentKindLabel('codex'), 'Codex');
  assert.equal(agentKindLabel('antigravity'), 'Antigravity');
  assert.equal(agentKindLabel('hermes'), 'Hermes');
  assert.equal(agentKindLabel('browser'), 'Browser automation');
  assert.equal(agentKindLabel('local'), 'Local agent');
  assert.equal(agentKindLabel('unknown-custom'), 'Custom agent');
  assert.equal(agentKindLabel(''), 'Custom agent');
});

test('initials: first and last word, one letter for one word, nothing for nothing', () => {
  assert.equal(initials('Ada King Lovelace'), 'AL');
  assert.equal(initials(' ada '), 'A');
  assert.equal(initials('  '), '');
});

test('wrapPath: breaks after each slash and keeps the text', () => {
  assert.equal(wrapPath('G:\\a\\b'), 'G:\\\u200ba\\\u200bb');
  assert.equal(wrapPath('/home/x').replaceAll('\u200b', ''), '/home/x');
  assert.equal(wrapPath('mkdir one'), 'mkdir one');
});

test('platformName: a proper name, or what the computer said', () => {
  assert.equal(platformName('windows'), 'Windows');
  assert.equal(platformName('Ubuntu 24.04'), 'Ubuntu 24.04');
});

test('deviceName: maker and model once each', () => {
  assert.equal(deviceName('samsung', 'SM-T531'), 'Samsung SM-T531');
  assert.equal(deviceName('OnePlus', 'ONEPLUS A6010'), 'ONEPLUS A6010');
  assert.equal(deviceName('Google', 'Pixel  9'), 'Google Pixel 9');
  assert.equal(deviceName('x', 'm'.repeat(80)).length, 60);
  assert.equal(deviceName(), '');
});
