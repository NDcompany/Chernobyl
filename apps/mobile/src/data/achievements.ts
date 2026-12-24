/** Counts what the person did (never in the demo) and says so when it earned something. */
import { router } from 'expo-router';
import { useAppStore } from '@/store/appStore';
import { rankOf, type Did } from '@/utils/achievements';
import { transportKind } from './transport';

export function did(what: Did): void {
  if (transportKind() === 'mock') return;
  const store = useAppStore.getState();
  const before = rankOf(store.stats).name;
  const earned = store.countDid(what);
  const rank = rankOf(useAppStore.getState().stats);
  const see = { label: 'See', run: () => router.push('/achievements') };
  if (rank.name !== before) {
    store.addToast(`You are now ${/^[AEIOU]/.test(rank.name) ? 'an' : 'a'} ${rank.name}`, 'success', {
      detail: earned[0] ? `Achievement: ${earned[0].title}` : 'A new rank',
      icon: 'medal',
      action: see,
    });
  } else if (earned.length) {
    store.addToast(earned[0].title, 'success', { detail: `Achievement: ${earned[0].how.toLowerCase()}`, icon: 'medal', action: see });
  }
}
