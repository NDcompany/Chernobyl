/**
 * ADR-027: the agents' accounts and limits, asked for when a screen shows them
 * and kept in memory only.
 */
import { useState } from 'react';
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
  /** ADR-034: the sign-in on its way to being used, while the computer changes it */
  switching?: string;
  use: (agentId: string, signInId: string) => void;
}

export function useAccounts(): Accounts {
  const offered = useAppStore((s) => s.features.includes(FEATURE_ACCOUNTS));
  const connected = useAppStore((s) => s.connection === 'connected');
  // another computer or another pairing: its answer is another entry
  const epoch = useAppStore((s) => `${s.transportEpoch}:${s.shown}`);
  const key = ['accounts', epoch];
  const [change, setChange] = useState<{ id?: string; error?: string }>({});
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
    error: change.error ?? q.error?.message,
    switching: change.id,
    use: (agentId, signInId) => {
      setChange({ id: signInId });
      ask(
        { type: 'sign_in_switch', agentId, signInId },
        (m, id) => {
          if (m.type !== 'accounts_result' || m.commandId !== id) return undefined;
          if (m.error) throw new Error(m.error);
          return m.accounts;
        },
        ANSWER_MS,
      ).then(
        (accounts) => {
          queryClient.setQueryData(key, accounts);
          setChange({});
        },
        (e: Error) => setChange({ error: e.message }),
      );
    },
    refresh: () => {
      setChange((c) => ({ id: c.id })); // an earlier refusal is old news
      void queryClient.fetchQuery({ queryKey: key, queryFn: () => read(true), staleTime: 0 }).catch(() => undefined);
    },
  };
}
