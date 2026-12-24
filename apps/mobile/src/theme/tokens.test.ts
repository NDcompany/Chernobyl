/**
 * Unit tests for design tokens. Run with `node --test src/theme/tokens.test.ts` from apps/mobile.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TAB_BAR_HEIGHT,
  agentColors,
  applyScheme,
  colors,
  currentScheme,
  radii,
  shadow,
  spacing,
  themed,
  typography,
} from './tokens.ts';

test('colors: palette invariants and contrast primitives', () => {
  assert.equal(colors.black, '#050505');
  assert.equal(colors.white, '#FFFFFF');
  assert.match(colors.success, /^#[0-9A-Fa-f]{6}$/);
  assert.match(colors.warning, /^#[0-9A-Fa-f]{6}$/);
  assert.match(colors.error, /^#[0-9A-Fa-f]{6}$/);
  // restrained backgrounds are hex colors
  assert.match(colors.successBg, /^#[0-9A-Fa-f]{6}$/);
  assert.match(colors.warningBg, /^#[0-9A-Fa-f]{6}$/);
  assert.match(colors.errorBg, /^#[0-9A-Fa-f]{6}$/);
});

test('spacing: monotonic scale progression', () => {
  const values = [
    spacing.xs,
    spacing.sm,
    spacing.md,
    spacing.lg,
    spacing.xl,
    spacing.xxl,
    spacing.xxxl,
    spacing.huge,
  ];
  for (let i = 1; i < values.length; i++) {
    assert.ok(values[i] > values[i - 1], `spacing index ${i} must be greater than ${i - 1}`);
  }
  assert.equal(spacing.xs, 4);
  assert.equal(spacing.huge, 40);
});

test('radii: screen, containers and pill scale', () => {
  assert.equal(radii.pill, 999);
  assert.equal(radii.screen, 34);
  assert.ok(radii.lg > radii.md && radii.md > radii.sm);
});

test('typography: variants have valid fontSize, lineHeight and fontWeights', () => {
  const variants = Object.keys(typography) as (keyof typeof typography)[];
  assert.ok(variants.length >= 10);
  for (const v of variants) {
    const style = typography[v];
    assert.ok(typeof style.fontSize === 'number' && style.fontSize > 0);
    assert.ok(typeof style.lineHeight === 'number' && style.lineHeight >= style.fontSize);
  }
  assert.equal(typography.mono.fontFamily, 'monospace');
  assert.equal(typography.eyebrow.textTransform, 'uppercase');
});

test('shadow and layout constants', () => {
  assert.equal(TAB_BAR_HEIGHT, 52);
  assert.ok(shadow.soft.elevation && shadow.soft.elevation > 0);
  assert.ok(shadow.lift.elevation && shadow.lift.elevation > shadow.soft.elevation);
});

const lum = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('dark: wrapped values follow the scheme, text and state colours stay readable', () => {
  const box = themed(() => ({ page: colors.white }));
  assert.equal(box.page, '#FFFFFF');
  applyScheme('dark');
  try {
    assert.equal(currentScheme(), 'dark');
    assert.equal(box.page, colors.white);
    assert.ok(lum(colors.white) < 0.02, 'the page is dark');
    for (const page of [colors.white, colors.surface2, colors.panel]) {
      for (const ink of [colors.black, colors.text, colors.text2, colors.success, colors.warning, colors.error]) {
        assert.ok(contrast(ink, page) >= 4.5, `${ink} on ${page}: ${contrast(ink, page).toFixed(2)}`);
      }
    }
    assert.ok(contrast(colors.text3, colors.white) >= 4.5);
    assert.ok(contrast(colors.warning, colors.warningBg) >= 4.5);
    assert.ok(contrast(colors.error, colors.errorBg) >= 4.5);
    assert.ok(contrast(colors.white, colors.black) >= 4.5, 'label on a filled button');
    for (const [name, hex] of Object.entries(agentColors)) {
      assert.ok(contrast(hex, colors.panel) >= 3, `${name}: ${contrast(hex, colors.panel).toFixed(2)}`);
    }
  } finally {
    applyScheme('light');
  }
  assert.equal(box.page, '#FFFFFF');
});
