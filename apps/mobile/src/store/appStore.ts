/**
 * Client-side state (Zustand): session/auth flags, settings, search and
 * filter state, toasts, connection status and in-flight command dedupe.
 * Server state (hosts/agents/sessions/permissions) lives in TanStack Query.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { applyCommandLifecycle, type CommandEntry } from '@chernobyl/domain';
import { nextId, type AgentKind, type ServerMessage } from '@chernobyl/protocol';
import type { TransportStatus } from '@/data/transport';
import { sqliteStorage } from '@/platform/storage';
import { remember } from '@/utils/terminal';
import type { ThemeChoice } from '@/theme/scheme';
import type { IconName } from '@/ui/icons';
import { NO_STATS, count, type Achievement, type Did, type Stats } from '@/utils/achievements';

export interface CommandRecord extends CommandEntry {
  permissionId?: string;
}

export type CommandRecordTracker = Record<string, CommandRecord>;

export type SessionFilter = 'all' | 'live' | 'waiting' | 'done' | 'stopped';
/** Sessions of one kind of agent, or of all of them. */
export type AgentFilter = 'all' | AgentKind;
/** Mirrors the transport union exactly — includes handshaking/denied (E2E). */
export type ConnectionStatus = TransportStatus;
export type ToastTone = 'default' | 'success' | 'warning' | 'error';

export interface ToastExtra {
  /** one quiet line under the message */
  detail?: string;
  icon?: IconName;
  /** a button in the message; it closes the message too */
  action?: { label: string; run: () => void };
}

export interface ToastItem extends ToastExtra {
  id: string;
  message: string;
  tone: ToastTone;
}

export interface Settings {
  push: boolean;
  approvalAlerts: boolean;
  sessionAlerts: boolean;
  theme: ThemeChoice;
  reduceMotion: 'system' | 'on';
  integrations: Record<AgentKind, boolean>;
  /** the person read how speech becomes text and wants it */
  voiceAgreed: boolean;
}

/** ADR-030: a paired computer. Its key is in the keystore under the same id. */
export interface KnownComputer {
  /** the pairing's host id */
  id: string;
  /** its own name; empty until it said it */
  name: string;
}

/** One line about a paired computer, on screen or not. */
export interface LinkGlance {
  connection: ConnectionStatus;
  /** requests that wait for the person */
  waiting: number;
  platform?: string;
}

export interface AppUser {
  /** what the app calls the person; empty until they say */
  name: string;
  /** a picture in the app's private folder */
  photo?: string;
  /** when they last changed either, here or on another phone of theirs; the newest wins (ADR-029 §5) */
  at?: number;
}

const DEFAULT_SETTINGS: Settings = {
  push: true,
  approvalAlerts: true,
  sessionAlerts: true,
  theme: 'system',
  reduceMotion: 'system',
  voiceAgreed: false,
  integrations: {
    'claude-code': true,
    opencode: true,
    codex: true,
    antigravity: true,
    hermes: true,
    goose: true,
    copilot: true,
    crush: true,
    browser: true,
    local: false,
    custom: true,
  },
};

const DEFAULT_USER: AppUser = { name: '' };

export interface AppState {
  onboarded: boolean;
  authed: boolean;
  user: AppUser;
  /** what this phone is called on the computers; empty means its model */
  deviceName: string;
  settings: Settings;
  connection: ConnectionStatus;
  /** when the connection was lost, or null while it is there; not persisted */
  downSince: number | null;
  /** the name of the computer on screen, kept so the app can name it while it is away */
  computer: string;
  /** the paired computers, in the order they were added */
  computers: KnownComputer[];
  /** the id of the one on screen; null in the demo */
  shown: string | null;
  /** how each paired computer is, by id; not persisted */
  links: Record<string, LinkGlance>;
  /** a code was accepted and the first connection has not been announced yet; not persisted */
  justPaired: boolean;
  /** what the person did, for the achievements; on this phone only */
  stats: Stats;
  /** `hello_ack.features` of the current host (e.g. FEATURE_TRANSCRIPT); not persisted. */
  features: string[];
  /**
   * Bumped when the active transport must be rebuilt (a new pairing was
   * saved). The provider re-runs its boot effect on change; not persisted.
   */
  transportEpoch: number;
  toasts: ToastItem[];
  homeQuery: string;
  agentsQuery: string;
  sessionsQuery: string;
  sessionFilter: SessionFilter;
  sessionAgent: AgentFilter;
  /** identical concurrent commands share a key and are sent only once */
  inFlight: Record<string, true>;
  /**
   * Command lifecycle per commandId (G1): acceptance and outcome are
   * distinct, and a terminal state is final. Server messages merge here
   * through the domain FSM — NOT through the ack.
   */
  commandStates: CommandRecordTracker;
  /** ADR-020: the last command lines per workspace id, newest first; on this phone only. */
  terminalHistory: Record<string, string[]>;

  completeOnboarding: () => void;
  signIn: () => void;
  signOut: () => void;
  addToast: (message: string, tone?: ToastTone, extra?: ToastExtra) => void;
  dismissToast: (id: string) => void;
  setConnection: (c: ConnectionStatus) => void;
  /** back in the foreground: time spent away is not a lost connection */
  restartDown: () => void;
  /** a scanned code: a new computer, or a new key for a known one; it comes on screen */
  addComputer: (id: string, name?: string) => void;
  removeComputer: (id: string) => void;
  nameComputer: (id: string, name: string) => void;
  /** `showComputer` in `@/data/links` is the way in */
  setShown: (id: string) => void;
  setGlance: (id: string, g: LinkGlance) => void;
  setJustPaired: (on: boolean) => void;
  /** counts it and returns the achievements it completed (`did` in `@/data/achievements` is the way in) */
  countDid: (did: Did) => Achievement[];
  setFeatures: (features: string[]) => void;
  bumpTransport: () => void;
  setQuery: (key: 'homeQuery' | 'agentsQuery' | 'sessionsQuery', value: string) => void;
  setSessionFilter: (f: SessionFilter) => void;
  setSessionAgent: (a: AgentFilter) => void;
  updateUser: (patch: Partial<AppUser>) => void;
  /** returns false when an identical command is already in flight */
  markInFlight: (key: string) => boolean;
  clearInFlight: (key: string) => void;
  /** records a command with unknown outcome (timed out or dropped after send) */
  setCommandUnknown: (
    commandId: string,
    meta?: { sessionId?: string; permissionId?: string },
  ) => void;
  /** feeds command_progress / command_result / ack through the domain FSM and reconciles */
  trackCommand: (msg: ServerMessage) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  toggleIntegration: (kind: AgentKind) => void;
  rememberCommand: (workspaceId: string, line: string) => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      onboarded: false,
      authed: false,
      user: DEFAULT_USER,
      deviceName: '',
      settings: DEFAULT_SETTINGS,
      connection: 'connecting',
      downSince: Date.now(),
      computer: '',
      computers: [],
      shown: null,
      links: {},
      justPaired: false,
      stats: NO_STATS,
      features: [],
      transportEpoch: 0,
      toasts: [],
      homeQuery: '',
      agentsQuery: '',
      sessionsQuery: '',
      sessionFilter: 'all',
      sessionAgent: 'all',
      inFlight: {},
      commandStates: {},
      terminalHistory: {},

      completeOnboarding: () => set({ onboarded: true }),
      signIn: () => set({ authed: true }),
      signOut: () => set({ authed: false, homeQuery: '', agentsQuery: '', sessionsQuery: '' }),

      // `ToastHost` closes each one after its time; the same message twice is one message
      addToast: (message, tone = 'default', extra) =>
        set((s) => ({
          toasts: [
            ...s.toasts.filter((t) => t.message !== message).slice(-1),
            { id: nextId('t'), message, tone, ...extra },
          ],
        })),
      dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

      setConnection: (connection) =>
        set((s) => ({ connection, downSince: connection === 'connected' ? null : (s.downSince ?? Date.now()) })),
      restartDown: () => set((s) => (s.downSince === null ? {} : { downSince: Date.now() })),
      addComputer: (id, name) =>
        set((s) => {
          const was = s.computers.find((c) => c.id === id);
          const next = { id, name: name || was?.name || '' };
          return {
            computers: was ? s.computers.map((c) => (c.id === id ? next : c)) : [...s.computers, next],
            shown: id,
            computer: next.name,
          };
        }),
      removeComputer: (id) =>
        set((s) => {
          const computers = s.computers.filter((c) => c.id !== id);
          const links = { ...s.links };
          delete links[id];
          const shown = computers.find((c) => c.id === s.shown) ?? computers[0];
          return { computers, links, shown: shown?.id ?? null, computer: shown?.name ?? '' };
        }),
      nameComputer: (id, name) =>
        set((s) =>
          s.computers.some((c) => c.id === id && c.name !== name)
            ? {
                computers: s.computers.map((c) => (c.id === id ? { ...c, name } : c)),
                ...(s.shown === id ? { computer: name } : {}),
              }
            : {},
        ),
      setShown: (shown) => set({ shown }),
      setGlance: (id, g) => set((s) => ({ links: { ...s.links, [id]: g } })),
      setJustPaired: (justPaired) => set({ justPaired }),
      countDid: (did) => {
        const { stats, earned } = count(get().stats, did, new Date());
        set({ stats });
        return earned;
      },
      setFeatures: (features) => set({ features }),

      bumpTransport: () => set((s) => ({ transportEpoch: s.transportEpoch + 1 })),

      setQuery: (key, value) => set({ [key]: value } as Pick<AppState, typeof key>),

      setSessionFilter: (sessionFilter) => set({ sessionFilter }),
      setSessionAgent: (sessionAgent) => set({ sessionAgent }),
      updateUser: (patch) =>
        set((s) => {
          const next = { ...s.user, ...patch };
          if (next.name === s.user.name && next.photo === s.user.photo) return {};
          // later than what another phone said, also when this clock is behind
          return { user: { ...next, at: Math.max(Date.now(), (s.user.at ?? 0) + 1) } };
        }),

      markInFlight: (key) => {
        if (get().inFlight[key]) return false;
        set((s) => ({ inFlight: { ...s.inFlight, [key]: true } }));
        return true;
      },
      clearInFlight: (key) =>
        set((s) => {
          const next = { ...s.inFlight };
          delete next[key];
          return { inFlight: next };
        }),

      setCommandUnknown: (commandId, meta) =>
        set((s) => ({
          commandStates: {
            ...s.commandStates,
            [commandId]: {
              state: 'unknown',
              sessionId: meta?.sessionId ?? s.commandStates[commandId]?.sessionId,
              permissionId: meta?.permissionId ?? s.commandStates[commandId]?.permissionId,
              error: 'not sure it worked: the computer may have run it',
            },
          },
        })),

      trackCommand: (msg) => {
        if (msg.type !== 'command_progress' && msg.type !== 'command_result' && msg.type !== 'ack') {
          return;
        }

        set((s) => {
          const current = s.commandStates[msg.commandId];

          // If current command has an UNKNOWN outcome, reconcile to the real result
          // when replayed command's ack/progress/result arrives after reconnect
          if (current?.state === 'unknown') {
            if (msg.type === 'command_result') {
              return {
                commandStates: {
                  ...s.commandStates,
                  [msg.commandId]: {
                    state: msg.status,
                    sessionId: msg.sessionId ?? current.sessionId,
                    permissionId: msg.permissionId ?? current.permissionId,
                    error: msg.error,
                  },
                },
              };
            }
            if (msg.type === 'command_progress') {
              return {
                commandStates: {
                  ...s.commandStates,
                  [msg.commandId]: {
                    state: msg.state,
                    sessionId: msg.sessionId ?? current.sessionId,
                    permissionId: current.permissionId,
                  },
                },
              };
            }
            if (msg.type === 'ack') {
              if (msg.ok) {
                return {
                  commandStates: {
                    ...s.commandStates,
                    [msg.commandId]: {
                      state: 'accepted',
                      sessionId: msg.sessionId ?? current.sessionId,
                      permissionId: msg.permissionId ?? current.permissionId,
                    },
                  },
                };
              } else {
                return {
                  commandStates: {
                    ...s.commandStates,
                    [msg.commandId]: {
                      state: 'failed',
                      error: msg.error ?? 'Command rejected',
                      sessionId: msg.sessionId ?? current.sessionId,
                      permissionId: msg.permissionId ?? current.permissionId,
                    },
                  },
                };
              }
            }
          }

          // Standard lifecycle for non-unknown commands
          if (msg.type === 'command_progress' || msg.type === 'command_result') {
            const next = applyCommandLifecycle(s.commandStates, msg);
            if (next === s.commandStates) return {};
            const merged: CommandRecordTracker = { ...(next as CommandRecordTracker) };
            if (current?.permissionId && merged[msg.commandId]) {
              merged[msg.commandId] = {
                ...merged[msg.commandId],
                permissionId: current.permissionId,
              };
            }
            return { commandStates: merged };
          }

          return {};
        });
      },

      updateSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
      toggleIntegration: (kind) =>
        set((s) => ({
          settings: {
            ...s.settings,
            integrations: { ...s.settings.integrations, [kind]: !(s.settings.integrations[kind] ?? true) },
          },
        })),
      rememberCommand: (workspaceId, line) =>
        set((s) => ({
          terminalHistory: {
            ...s.terminalHistory,
            [workspaceId]: remember(s.terminalHistory[workspaceId] ?? [], line),
          },
        })),
    }),
    {
      name: 'chernobyl-app',
      storage: createJSONStorage(() => sqliteStorage),
      partialize: (s) => ({
        onboarded: s.onboarded,
        authed: s.authed,
        user: s.user,
        deviceName: s.deviceName,
        settings: s.settings,
        terminalHistory: s.terminalHistory,
        computer: s.computer,
        computers: s.computers,
        shown: s.shown,
        stats: s.stats,
      }),
      // settings saved by an older app lack newer integrations (antigravity): defaults fill them in
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<AppState>;
        return {
          ...current,
          ...p,
          // up to 0.2.0 this was a sample person with an email address
          user: p.user && !('email' in p.user) ? p.user : current.user,
          stats: { ...current.stats, ...p.stats },
          settings: {
            ...current.settings,
            ...p.settings,
            integrations: { ...current.settings.integrations, ...p.settings?.integrations },
          },
        };
      },
    },
  ),
);
