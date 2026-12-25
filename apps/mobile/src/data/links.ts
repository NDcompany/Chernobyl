/**
 * The paired computers (ADR-030). Every one has its own connection, snapshot and
 * features; one is on screen. Its state is what `useSnapshot`, `getTransport` and
 * the store's connection fields hold, so a screen shows one computer and never a
 * mixture: agents have the same ids on every computer.
 */
import { router } from 'expo-router';
import { createSeedSnapshot, type Snapshot } from '@chernobyl/protocol';
import { useAppStore, type LinkGlance } from '@/store/appStore';
import { waitingCount } from '@/utils/alerts';
import { computers, hostById } from './selectors';
import { STATE_KEY, queryClient } from './state';
import { setTransport, type Transport } from './transport';

export interface Link {
  /** the pairing's host id; 'demo' and 'dev' for the two connections without a pairing */
  id: string;
  transport: Transport;
  /** paired and encrypted, so its alerts may keep the app running (ADR-011 §4) */
  e2e: boolean;
  onion?: string;
  snapshot: Snapshot;
  features: string[];
  /** when the connection was lost, or null while it is there */
  downSince: number | null;
  /** the same, kept until the computer's first message after it came back */
  away: number | null;
}

export const EMPTY: Snapshot = { hosts: [], agents: [], sessions: [], permissions: [], activity: [] };

let links: Link[] = [];
let current: Link | undefined;

export const allLinks = (): readonly Link[] => links;

export const isShown = (link: Link): boolean => link === current;

export function newLink(id: string, transport: Transport, more: Partial<Link> = {}): Link {
  const now = Date.now();
  return {
    id,
    transport,
    e2e: false,
    // ADR-009: a real computer starts empty, never with the demo's data shown as its own
    snapshot: transport.kind === 'mock' ? createSeedSnapshot() : EMPTY,
    features: [],
    downSince: now,
    away: now,
    ...more,
  };
}

/** What to call it, and the computer one of its agents is on. */
export function linkName(link: Link, hostId?: string): string {
  const known = useAppStore.getState().computers.find((c) => c.id === link.id)?.name;
  return (hostId && hostById(link.snapshot, hostId)?.name) || known || computers(link.snapshot)[0]?.name || 'your computer';
}

/** Puts one computer on screen. */
function mirror(link: Link): void {
  current = link;
  setTransport(link.transport);
  queryClient.setQueryData<Snapshot>(STATE_KEY, link.snapshot);
  useAppStore.setState({
    connection: link.transport.status(),
    downSince: link.downSince,
    features: link.features,
    computer: useAppStore.getState().computers.find((c) => c.id === link.id)?.name ?? '',
  });
}

/** The provider built the connections: shows the one that was on screen last. */
export function setLinks(next: Link[]): void {
  links = next;
  const { shown } = useAppStore.getState();
  const link = next.find((l) => l.id === shown) ?? next[0];
  if (link) mirror(link);
  else current = undefined;
}

/** Another computer on screen. Pages of the one before are closed first: what they show is not on this one. */
export function showComputer(id: string): void {
  const store = useAppStore.getState();
  if (store.shown === id || !store.computers.some((c) => c.id === id)) return;
  if (router.canDismiss()) router.dismissAll();
  store.setShown(id);
  // not built yet (an alert that opened the app): the provider starts with it
  const link = links.find((l) => l.id === id);
  if (link) mirror(link);
}

/** Opens a page of a computer; without one, of the computer on screen. */
export function openOn(id: string | undefined, url: string): void {
  if (id && useAppStore.getState().computers.length) {
    if (!useAppStore.getState().computers.some((c) => c.id === id)) return; // forgotten since
    showComputer(id);
  }
  router.push(url);
}

/** What the other screens say about a computer that is not on screen. */
export function glance(link: Link): void {
  const host = link.snapshot.hosts[0];
  const next: LinkGlance = {
    connection: link.transport.status(),
    waiting: waitingCount(link.snapshot),
    platform: host?.platform,
  };
  const { links: all, setGlance } = useAppStore.getState();
  const was = all[link.id];
  if (was && was.connection === next.connection && was.waiting === next.waiting && was.platform === next.platform) return;
  setGlance(link.id, next);
}
