/**
 * Sessions tab — chips for the agent and the status (what the badges say)
 * plus search; every row opens the session workspace.
 */
import { Redirect, useRouter } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';
import type { AgentKind } from '@chernobyl/protocol';
import { spacing, TAB_BAR_HEIGHT, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore, type SessionFilter } from '@/store/appStore';
import { useSnapshot } from '@/data/state';
import { agentById, byActivity, hostById, searchSessions } from '@/data/selectors';
import { ComputerSwitch } from '@/ui/computers';
import { Chip, SearchField } from '@/ui/primitives';
import { Screen, PageHeader, EmptyState, NewTaskButton } from '@/ui/surface';
import { SessionRow } from '@/ui/lists';
import { AgentMark } from '@/ui/agentMark';
import { agentKindLabel } from '@/utils/format';

const FILTERS: { key: SessionFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'live', label: 'Live' },
  { key: 'waiting', label: 'Needs you' },
  { key: 'done', label: 'Done' },
  { key: 'stopped', label: 'Stopped' },
];

export default function SessionsScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  const query = useAppStore((s) => s.sessionsQuery);
  const setQuery = useAppStore((s) => s.setQuery);
  const filter = useAppStore((s) => s.sessionFilter);
  const setFilter = useAppStore((s) => s.setSessionFilter);
  const sessionAgent = useAppStore((s) => s.sessionAgent);
  const setSessionAgent = useAppStore((s) => s.setSessionAgent);
  const snapshot = useSnapshot();
  const router = useRouter();

  if (!authed) return <Redirect href="/sign-in" />;

  // the kinds that are on this computer; one kind needs no filter
  const kinds = [...new Set(snapshot.agents.map((a) => a.kind))];
  // a kind that went away (another computer) must not hide everything
  const kind = kinds.includes(sessionAgent as AgentKind) ? sessionAgent : 'all';
  const sessions = searchSessions(snapshot, query, filter, kind).sort(byActivity);
  const countFor = (f: SessionFilter) => searchSessions(snapshot, query, f, kind).length;

  return (
    <Screen header={<PageHeader title="Sessions" below={<ComputerSwitch />} onBack={null} right={<NewTaskButton />} />} bottomInset={TAB_BAR_HEIGHT} contentStyle={{ gap: spacing.md }}>
      <SearchField
        value={query}
        onChangeText={(v) => setQuery('sessionsQuery', v)}
        placeholder="Search sessions…"
      />

      {kinds.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.filters}
          contentContainerStyle={{ gap: spacing.sm, paddingRight: spacing.xl }}
        >
          <Chip label="All agents" active={kind === 'all'} onPress={() => setSessionAgent('all')} />
          {kinds.map((k) => (
            <Chip
              key={k}
              label={agentKindLabel(k)}
              icon={<AgentMark kind={k} size={16} />}
              active={kind === k}
              onPress={() => setSessionAgent(k)}
            />
          ))}
        </ScrollView>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filters}
        contentContainerStyle={{ gap: spacing.sm, paddingRight: spacing.xl }}
      >
        {FILTERS.filter((f) => f.key !== 'stopped' || filter === 'stopped' || countFor('stopped') > 0).map((f) => (
          <Chip
            key={f.key}
            label={f.label}
            count={countFor(f.key)}
            active={filter === f.key}
            onPress={() => setFilter(f.key)}
          />
        ))}
      </ScrollView>

      {sessions.length === 0 ? (
        filter === 'all' && kind === 'all' && !query.trim() ? (
          <EmptyState
            icon="layers"
            title="No sessions yet"
            caption="Start a task and it appears here."
            actionLabel="New task"
            onAction={() => router.push('/new-task')}
          />
        ) : (
          <EmptyState
            icon="search"
            title="Nothing in this filter"
            caption="No session matches the current filter and search."
            actionLabel="Reset filters"
            onAction={() => {
              setFilter('all');
              setSessionAgent('all');
              setQuery('sessionsQuery', '');
            }}
          />
        )
      ) : (
        sessions.map((s) => (
          <SessionRow
            key={s.id}
            session={s}
            agent={agentById(snapshot, s.agentId)}
            host={hostById(snapshot, s.hostId)}
            onPress={() => router.push(`/session/${s.id}`)}
          />
        ))
      )}
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  filters: { flexGrow: 0 },
}));
