/**
 * ADR-027: the agents' accounts and limits, asked for when a screen shows them
 * and kept in memory only.
 */
import { useQuery } from '@tanstack/react-query';
import { FEATURE_ACCOUNTS, type AgentAccount } from '@chernobyl/protocol';
import { useAppStore } from '@/store/appStore';
import { ask } from './ask';
import { queryClient } from './state';

/** Each program is asked in turn on the computer, up to about 20 s in all. */
const ANSWER_MS = 45_000;
const FRESH_MS = 2 * 60_000;

const read = (refresh: boolean): Promise<AgentAccount[]> =>
  ask(
    { type: 'accounts_read', ...(refresh ? { refresh: true } : {}) },
    (m, id) => (m.type === 'accounts_result' && m.commandId === id ? m.accounts : undefined),
    ANSWER_MS,
  );

export interface Accounts {
  /** the computer is new enough to say */
  offered: boolean;
  accounts: AgentAccount[];
  loading: boolean;
  error?: string;
  refresh: () => void;
}

export function useAccounts(): Accounts {
  const offered = useAppStore((s) => s.features.includes(FEATURE_ACCOUNTS));
  const connected = useAppStore((s) => s.connection === 'connected');
  // another computer or another pairing: its answer is another entry
  const epoch = useAppStore((s) => `${s.transportEpoch}:${s.shown}`);
  const key = ['accounts', epoch];
  const q = useQuery<AgentAccount[]>({
    queryKey: key,
    queryFn: () => read(false),
    enabled: offered && connected,
    staleTime: FRESH_MS,
    refetchOnMount: true,
  });
  return {
    offered,
    accounts: q.data ?? [],
    loading: q.isFetching,
    error: q.error?.message,
    refresh: () =>
      void queryClient.fetchQuery({ queryKey: key, queryFn: () => read(true), staleTime: 0 }).catch(() => undefined),
  };
}
