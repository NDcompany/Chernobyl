/**
 * ADR-028: what works for a session besides its conversation, asked for while a
 * screen shows it. Memory only, like the conversation itself.
 */
import { useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { FEATURE_WORK, type SessionWork, type WorkServerMessage } from '@chernobyl/protocol';
import { useAppStore } from '@/store/appStore';
import { ask } from './ask';

/** The first answer can take the computer several seconds: hundreds of small files. */
const ANSWER_MS = 30_000;
const FORGET_MS = 5 * 60_000;

export type AgentTranscript = NonNullable<WorkServerMessage['transcript']>;

export interface Asked<T> {
  /** the computer is new enough to say */
  offered: boolean;
  data?: T;
  loading: boolean;
  error?: string;
  refresh: () => void;
}

function useAsked<T>(key: string[], read: () => Promise<T>, everyMs: number | false, wanted: boolean): Asked<T> {
  const offered = useAppStore((s) => s.features.includes(FEATURE_WORK));
  const connected = useAppStore((s) => s.connection === 'connected');
  // another computer or another pairing: its answer is another entry
  const epoch = useAppStore((s) => `${s.transportEpoch}:${s.shown}`);
  const focused = useIsFocused();
  const q = useQuery<T>({
    queryKey: ['work', epoch, ...key],
    queryFn: read,
    enabled: wanted && offered && connected && focused,
    staleTime: 3000,
    gcTime: FORGET_MS,
    refetchOnMount: true,
    refetchInterval: everyMs,
  });
  return {
    offered,
    data: q.data,
    loading: q.isFetching,
    error: q.error?.message,
    refresh: () => void q.refetch(),
  };
}

export function useSessionWork(sessionId: string, everyMs: number, wanted = true): Asked<SessionWork> {
  return useAsked(
    [sessionId],
    () =>
      ask(
        { type: 'work_read', sessionId },
        (m, id) => (m.type === 'work_result' && m.commandId === id ? m.work : undefined),
        ANSWER_MS,
      ),
    everyMs,
    wanted,
  );
}

/** One sub-agent's conversation; read again while it works. */
export function useAgentTranscript(sessionId: string, agentId: string, running: boolean): Asked<AgentTranscript> {
  return useAsked(
    [sessionId, agentId],
    () =>
      ask(
        { type: 'work_read', sessionId, agentId },
        (m, id) => (m.type === 'work_result' && m.commandId === id ? m.transcript : undefined),
        ANSWER_MS,
      ),
    running ? 4000 : false,
    true,
  );
}
