/**
 * Pure selectors over the snapshot — shared so counts, filters and pending
 * logic stay consistent between the dashboard, badges and detail screens.
 */
import { isStalePermission } from '@chernobyl/protocol';
import type { SessionFilter } from '@/store/appStore';
import type {
  ActivityEvent,
  Agent,
  Host,
  PermissionRequest,
  Session,
  Snapshot,
} from '@chernobyl/protocol';

export const EMPTY_SNAPSHOT: Snapshot = {
  hosts: [],
  agents: [],
  sessions: [],
  permissions: [],
  activity: [],
};

export function isPending(p: PermissionRequest, now: number): boolean {
  return p.status === 'pending' && !isStalePermission(p, now);
}

export function pendingPermissions(s: Snapshot, now: number): PermissionRequest[] {
  return s.permissions.filter((p) => isPending(p, now));
}

export function decidedPermissions(s: Snapshot): PermissionRequest[] {
  return s.permissions
    .filter((p) => p.status === 'approved' || p.status === 'rejected')
    .sort((a, b) => (b.decidedAt ?? b.requestedAt) - (a.decidedAt ?? a.requestedAt));
}

/** ADR-009: the companion is serving demo data (its mock adapter) somewhere in this snapshot. */
export function hasSimulatedData(s: Snapshot): boolean {
  return s.hosts.some((h) => h.simulated) || s.agents.some((a) => a.simulated);
}

export function hostById(s: Snapshot, id: string): Host | undefined {
  return s.hosts.find((h) => h.id === id);
}

export function agentById(s: Snapshot, id: string): Agent | undefined {
  return s.agents.find((a) => a.id === id);
}

export function sessionById(s: Snapshot, id: string): Session | undefined {
  return s.sessions.find((x) => x.id === id);
}

export function permissionById(s: Snapshot, id: string): PermissionRequest | undefined {
  return s.permissions.find((p) => p.id === id);
}

/**
 * Where a request opens (inbox rows, notification taps): the conversation
 * scrolled to its tool card when it belongs to a transcript session and the
 * host speaks FEATURE_TRANSCRIPT (`live`), else the request screen (ADR-015 §5).
 */
export function permissionHref(s: Snapshot, p: PermissionRequest, live: boolean): string {
  if (live && p.toolItemId && sessionById(s, p.sessionId)?.transcript) {
    return `/session/${p.sessionId}?focus=${encodeURIComponent(p.toolItemId)}`;
  }
  return `/permission/${p.id}`;
}

export function sessionsForAgent(s: Snapshot, agentId: string): Session[] {
  return s.sessions
    .filter((x) => x.agentId === agentId)
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt);
}

/** The filters of the Sessions tab; they match what the badges say. */
export function inFilter(x: Session, filter: SessionFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'waiting':
      return x.status === 'waiting';
    case 'live':
      return x.status === 'running' || (x.livePc === true && x.status !== 'waiting');
    case 'stopped':
      return x.status === 'interrupted' && !x.livePc;
    case 'done':
      return (x.status === 'completed' || x.status === 'idle') && !x.livePc;
  }
}

/** Sessions someone works in right now, here or on the computer, and those that wait for an answer. */
export function activeSessions(s: Snapshot, agentId?: string): Session[] {
  return s.sessions.filter((x) => isBusy(x) && (agentId == null || x.agentId === agentId));
}

const isBusy = (x: Session): boolean => inFilter(x, 'live') || inFilter(x, 'waiting');

/** Working ones first, then the newest: what a person looks for. */
export function byActivity(a: Session, b: Session): number {
  return Number(isBusy(b)) - Number(isBusy(a)) || b.lastActivityAt - a.lastActivityAt;
}

export interface Computer {
  name: string;
  platform: string;
  status: Host['status'];
  lastSeenAt: number;
  simulated: boolean;
}

/** "Claude Code", with the computer's name only when there are several to tell apart. */
export function agentLine(s: Snapshot, agent?: Agent, host?: Host): string {
  const name = agent?.name ?? 'Agent';
  return host && computers(s).length > 1 ? `${name} · ${host.name}` : name;
}

/** Each agent reports its own host record; a person has one computer per name. */
export function computers(s: Snapshot): Computer[] {
  const out = new Map<string, Computer>();
  for (const h of s.hosts) {
    const was = out.get(h.name);
    out.set(h.name, {
      name: h.name,
      platform: h.platform,
      status: was?.status === 'connected' ? was.status : h.status,
      lastSeenAt: Math.max(was?.lastSeenAt ?? 0, h.lastSeenAt),
      simulated: Boolean(h.simulated) || Boolean(was?.simulated),
    });
  }
  return [...out.values()];
}

export function recentActivity(s: Snapshot, limit = 6): ActivityEvent[] {
  return [...s.activity].sort((a, b) => b.ts - a.ts).slice(0, limit);
}

export function activityFor(s: Snapshot, ids: Set<string>): ActivityEvent[] {
  return s.activity
    .filter((e) => e.refId != null && ids.has(e.refId))
    .sort((a, b) => b.ts - a.ts)
    .slice(0, 8);
}

export function searchAgents(s: Snapshot, query: string): Agent[] {
  const q = query.trim().toLowerCase();
  if (!q) return s.agents;
  return s.agents.filter((a) => {
    const host = hostById(s, a.hostId);
    return (
      a.name.toLowerCase().includes(q) ||
      a.kind.includes(q) ||
      a.capabilities.some((c) => c.toLowerCase().includes(q)) ||
      (host?.name.toLowerCase().includes(q) ?? false)
    );
  });
}

export function searchSessions(s: Snapshot, query: string, status: SessionFilter, agentKind = 'all'): Session[] {
  const q = query.trim().toLowerCase();
  return s.sessions.filter((x) => {
    if (agentKind !== 'all' && agentById(s, x.agentId)?.kind !== agentKind) return false;
    if (!inFilter(x, status)) return false;
    if (!q) return true;
    const agent = agentById(s, x.agentId);
    return (
      x.title.toLowerCase().includes(q) ||
      x.project.toLowerCase().includes(q) ||
      (agent?.name.toLowerCase().includes(q) ?? false)
    );
  });
}
