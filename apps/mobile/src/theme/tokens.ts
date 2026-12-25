/**
 * CHERNOBYL design tokens — taken from the monochrome reference:
 * black + white, thin contours, restrained borders, generous whitespace.
 */
import type { TextStyle, ViewStyle } from 'react-native';

export type Scheme = 'light' | 'dark';

let scheme: Scheme = 'light';
export const currentScheme = (): Scheme => scheme;
/** Only `src/theme/scheme.ts` calls this: it also re-renders the screens. */
export const applyScheme = (next: Scheme): void => {
  scheme = next;
};

/**
 * Values that depend on the palette: built once per scheme, read through the
 * current one. Module-level styles and colour maps must be wrapped in it
 * (`const styles = themed(() => StyleSheet.create({ ... }))`), or they keep
 * the colours of the moment the file was loaded.
 */
export function themed<T extends object>(make: () => T): T {
  const cache: Partial<Record<Scheme, T>> = {};
  return new Proxy({} as T, {
    get: (_, key) => Reflect.get((cache[scheme] ??= make()), key),
  });
}

const light = {
  /** ink: text on the page, filled buttons, icons, strong borders */
  black: '#050505',
  /** paper: the page, cards, and labels on ink */
  white: '#FFFFFF',
  /** always dark: page headers, code, commands and the camera; its text is `onPanel` */
  panel: '#050505',
  onPanel: '#FFFFFF',
  onPanel2: 'rgba(255,255,255,0.72)',
  /** the live dot on `panel` */
  live: '#6CC58F',
  presentation: '#D0D0D0',
  surface2: '#F3F3F3',
  track: '#E8E8E8',
  /** a switch that is on, under a white knob */
  switchOn: '#050505',
  text: '#111111',
  text2: '#666666',
  text3: '#8B8B8B',
  border: '#D2D2D2',
  borderStrong: '#050505',
  /** restrained state colors — never decorative */
  success: '#2F7D4F',
  successBg: '#EAF4EE',
  warning: '#9A6B00',
  warningBg: '#FBF1DC',
  error: '#A32B2B',
  errorBg: '#FBECEB',
};

/** The same roles on a dark page: ink and paper swap, `panel` stays dark. */
const dark: Record<keyof typeof light, string> = {
  black: '#F4F4F5',
  white: '#0B0B0D',
  panel: '#17171A',
  onPanel: '#FFFFFF',
  onPanel2: 'rgba(255,255,255,0.72)',
  /** the live dot on `panel` */
  live: '#6CC58F',
  presentation: '#26262A',
  surface2: '#1A1A1E',
  track: '#2A2A2F',
  switchOn: '#85858D',
  text: '#F2F2F3',
  text2: '#A6A6AD',
  text3: '#85858D',
  border: '#2E2E34',
  borderStrong: '#F4F4F5',
  success: '#6CC58F',
  successBg: '#12261A',
  warning: '#E0B44C',
  warningBg: '#2A2210',
  error: '#F08A8A',
  errorBg: '#2E1616',
};

export const colors = themed(() => (scheme === 'dark' ? dark : light));

/**
 * Agent identity accents — used only by `AgentMark` (`src/ui/agentMark.tsx`), never for text or
 * state. Each keeps ≥3:1 against both `white` and `black` (non-text contrast), so a mark reads on
 * light cards and on the dark header alike.
 */
export const agentColors = {
  /** Claude Code: warm terracotta (3.1:1 on white, 6.5:1 on black) */
  claude: '#D97757',
  /** Codex: cool teal (4.2:1 on white, 4.8:1 on black) */
  codex: '#0F8A7E',
  /** OpenCode: indigo (5.4:1 on white, 3.8:1 on black) */
  opencode: '#5B5FC7',
  /** Antigravity: violet (4.2:1 on white, 5.0:1 on black) */
  antigravity: '#8B5CF6',
  /** Hermes: amber (3.6:1 on white, 5.8:1 on black) */
  hermes: '#B7791F',
  /** Goose: sky blue (4.1:1 on white, 5.1:1 on black) */
  goose: '#0284C7',
  /** Copilot: magenta (4.8:1 on white, 4.3:1 on black) */
  copilot: '#C2417C',
  /** Crush: pink (4.0:1 on white, 5.3:1 on black) */
  crush: '#E0457B',
  /** every other agent (browser, local/Ollama, custom, unknown) */
  generic: '#666666',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 40,
} as const;

export const radii = {
  screen: 34,
  lg: 24,
  md: 16,
  sm: 12,
  pill: 999,
} as const;

export type TextVariant =
  | 'display'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'body'
  | 'bodyStrong'
  | 'sm'
  | 'smStrong'
  | 'xs'
  | 'eyebrow'
  | 'mono';

export const typography: Record<TextVariant, TextStyle> = {
  display: { fontSize: 40, lineHeight: 46, fontWeight: '400', letterSpacing: -0.6 },
  h1: { fontSize: 27, lineHeight: 33, fontWeight: '700', letterSpacing: -0.5 },
  h2: { fontSize: 21, lineHeight: 27, fontWeight: '700', letterSpacing: -0.3 },
  h3: { fontSize: 17, lineHeight: 23, fontWeight: '600', letterSpacing: -0.2 },
  body: { fontSize: 15, lineHeight: 22, fontWeight: '400' },
  bodyStrong: { fontSize: 15, lineHeight: 22, fontWeight: '600' },
  sm: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  smStrong: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  xs: { fontSize: 11.5, lineHeight: 15, fontWeight: '500' },
  eyebrow: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    letterSpacing: 1.4,
    textTransform: 'uppercase',
  },
  mono: {
    fontSize: 13,
    lineHeight: 19,
    fontFamily: 'monospace',
  },
};

export const shadow = {
  soft: {
    shadowColor: '#050505',
    shadowOpacity: 0.08,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 3,
  },
  lift: {
    shadowColor: '#050505',
    shadowOpacity: 0.14,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
} satisfies Record<string, ViewStyle>;

/** Tab bar height including the home-indicator inset budget. */
export const TAB_BAR_HEIGHT = 52;
