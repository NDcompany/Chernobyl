/**
 * Light or dark: the user's choice, or the phone's own setting. A screen (and
 * every `memo` component that reads colours) calls `useScheme()` to be drawn
 * again when it changes.
 */
import { useSyncExternalStore } from 'react';
import { Appearance } from 'react-native';
import * as SystemUI from 'expo-system-ui';
import { applyScheme, colors, currentScheme, type Scheme } from './tokens';

export type ThemeChoice = 'system' | Scheme;

let choice: ThemeChoice = 'system';
const listeners = new Set<() => void>();

function update(): void {
  const next = choice === 'system' ? (Appearance.getColorScheme() === 'dark' ? 'dark' : 'light') : choice;
  if (next === currentScheme()) return;
  applyScheme(next);
  listeners.forEach((l) => l());
  // the window behind the screens, seen during transitions
  void SystemUI.setBackgroundColorAsync(colors.white).catch(() => undefined);
}

Appearance.addChangeListener(update);

export function setTheme(next: ThemeChoice): void {
  choice = next;
  update();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useScheme(): Scheme {
  return useSyncExternalStore(subscribe, currentScheme, currentScheme);
}
