/**
 * Server-state wiring: one TanStack Query holds the snapshot of the computer
 * on screen; the provider merges transport events through the reducer and
 * writes it here (ADR-030: links.ts). Screens read with useSnapshot() and
 * write through useCommands().
 */
import { QueryClient, useQuery } from '@tanstack/react-query';
import { createSeedSnapshot, type Snapshot } from '@chernobyl/protocol';
import { EMPTY_SNAPSHOT } from './selectors';

export const STATE_KEY = ['chernobyl-state'] as const;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: Infinity,
      gcTime: Infinity,
      retry: false,
      refetchOnMount: false,
      refetchOnWindowFocus: false,
    },
  },
});

// seed once so the first paint has realistic data (the host hello_ack replaces it)
queryClient.setQueryData<Snapshot>(STATE_KEY, createSeedSnapshot());

export function useSnapshot(): Snapshot {
  const { data } = useQuery<Snapshot>({
    queryKey: STATE_KEY,
    queryFn: async () => queryClient.getQueryData<Snapshot>(STATE_KEY) ?? createSeedSnapshot(),
  });
  return data ?? EMPTY_SNAPSHOT;
}
