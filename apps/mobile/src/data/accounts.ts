/**
 * ADR-027: the agents' accounts and limits, asked for when a screen shows them
 * and kept in memory only. The answer may come before or after its ack.
 */
import { useQuery } from '@tanstack/react-query';
import { FEATURE_ACCOUNTS, nextId, type AgentAccount } from '@chernobyl/protocol';
import { useAppStore } from '@/store/appStore';
import { starting, theComputer } from './computer';
import { queryClient } from './state';
import { getTransport } from './transport';

/** Each program is asked in turn on the computer, up to about 20 s in all. */
const ANSWER_MS = 45_000;
const FRESH_MS = 2 * 60_000;

async function read(refresh: boolean): Promise<AgentAccount[]> {
  const transport = getTransport();
  const commandId = nextId('acc');
  return new Promise((resolve, reject) => {
    const off = transport.subscribe((m) => {
      if (m.type !== 'accounts_result' || m.commandId !== commandId) return;
      end();
      resolve(m.accounts);
    });
    const fail = (message: string) => {
      end();
      reject(new Error(message));
    };
    const timer = setTimeout(() => fail(`${starting(theComputer())} did not answer in time`), ANSWER_MS);
    const end = () => {
      clearTimeout(timer);
      off();
    };
    transport.send({ type: 'accounts_read', commandId, ...(refresh ? { refresh: true } : {}) }).then(
      (ack) => ack.ok || fail(ack.error ?? `${starting(theComputer())} did not answer`),
      () => fail(`Can’t reach ${theComputer()}`),
    );
  });
}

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
  // another pairing is another computer: its answer is another entry
  const epoch = useAppStore((s) => s.transportEpoch);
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
