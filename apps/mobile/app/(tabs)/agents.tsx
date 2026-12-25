/**
 * Agents tab — search + full list with per-agent session counts.
 */
import { Redirect, useRouter } from 'expo-router';
import { spacing, TAB_BAR_HEIGHT } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore } from '@/store/appStore';
import { useSnapshot } from '@/data/state';
import { activeSessions, hostById, searchAgents, sessionsForAgent } from '@/data/selectors';
import { ComputerSwitch } from '@/ui/computers';
import { SearchField } from '@/ui/primitives';
import { Screen, PageHeader, EmptyState, NewTaskButton } from '@/ui/surface';
import { AgentCard } from '@/ui/lists';

export default function AgentsScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  const query = useAppStore((s) => s.agentsQuery);
  const setQuery = useAppStore((s) => s.setQuery);
  const snapshot = useSnapshot();
  const router = useRouter();

  if (!authed) return <Redirect href="/sign-in" />;

  const agents = searchAgents(snapshot, query);

  return (
    <Screen header={<PageHeader title="Agents" below={<ComputerSwitch />} onBack={null} right={<NewTaskButton />} />} bottomInset={TAB_BAR_HEIGHT} contentStyle={{ gap: spacing.md }}>
      <SearchField
        value={query}
        onChangeText={(v) => setQuery('agentsQuery', v)}
        placeholder="Search agents…"
      />

      {agents.length === 0 ? (
        query.trim() ? (
          <EmptyState
            icon="search"
            title="No matching agents"
            caption={`Nothing matches “${query.trim()}”. Try another name.`}
            actionLabel="Clear search"
            onAction={() => setQuery('agentsQuery', '')}
          />
        ) : (
          <EmptyState
            icon="bot"
            title="No agents connected"
            caption="Connect your computer and its agents appear here."
            actionLabel="Connect your computer"
            onAction={() => router.push('/connect-host')}
          />
        )
      ) : (
        agents.map((a) => (
          <AgentCard
            key={a.id}
            agent={a}
            host={hostById(snapshot, a.hostId)}
            activeCount={activeSessions(snapshot, a.id).length}
            totalCount={sessionsForAgent(snapshot, a.id).length}
            onPress={() => router.push(`/agent/${a.id}`)}
          />
        ))
      )}
    </Screen>
  );
}
