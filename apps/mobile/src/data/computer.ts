/**
 * What to call the computer in a sentence: its own name. "your computer" only
 * before the first connection, when there is no name yet.
 */
import type { Snapshot } from '@chernobyl/protocol';
import { useAppStore } from '@/store/appStore';
import { computers, hostById } from './selectors';
import { STATE_KEY, queryClient, useSnapshot } from './state';

function nameIn(s: Snapshot | undefined, hostId: string | undefined, saved: string): string {
  const host = s && hostId ? hostById(s, hostId)?.name : undefined;
  if (host) return host;
  const all = s ? computers(s) : [];
  return (all.length === 1 ? all[0].name : saved) || 'your computer';
}

/** `hostId`: the computer a session or a request belongs to; without it the connected one. */
export function useTheComputer(hostId?: string): string {
  return nameIn(useSnapshot(), hostId, useAppStore((s) => s.computer));
}

/** The same outside a component. */
export function theComputer(hostId?: string): string {
  return nameIn(queryClient.getQueryData<Snapshot>(STATE_KEY), hostId, useAppStore.getState().computer);
}

/** At the start of a sentence: "Your computer", while a computer's own name stays as it is. */
export const starting = (name: string): string => (name === 'your computer' ? 'Your computer' : name);
