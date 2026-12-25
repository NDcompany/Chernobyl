/**
 * Home: which computer this is, what waits for an answer, the sessions, how much
 * of each agent's limit is left, the agents and what happened lately.
 */
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import type { Snapshot } from '@chernobyl/protocol';
import { useAccounts } from '@/data/accounts';
import { starting, useTheComputer } from '@/data/computer';
import { colors, spacing, radii, TAB_BAR_HEIGHT, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore } from '@/store/appStore';
import { useSnapshot } from '@/data/state';
import { transportKind } from '@/data/transport';
import { useLiveEnabled } from '@/data/live';
import {
  activeSessions,
  agentById,
  byActivity,
  hostById,
  pendingPermissions,
  permissionHref,
  recentActivity,
  searchAgents,
  searchSessions,
  sessionById,
} from '@/data/selectors';
import { useNow } from '@/hooks/useReducedMotion';
import { relativeTime } from '@/utils/format';
import { Button, SearchField, SectionTitle, Text } from '@/ui/primitives';
import { LimitGlance } from '@/ui/limits';
import { Card, Screen, LightStatusBar, SimulationBadge } from '@/ui/surface';
import { AgentCard, ActivityRow, PermissionCard, SessionRow } from '@/ui/lists';
import { BlackShape, Wordmark } from '@/ui/graphics';
import { Avatar } from '@/ui/avatar';
import { ComputerSwitch, OthersWaiting } from '@/ui/computers';

/** Maps an activity refId to the screen it belongs to. */
function routeForRef(snapshot: Snapshot, refId: string | undefined): string | undefined {
  if (!refId) return undefined;
  if (sessionById(snapshot, refId)) return `/session/${refId}`;
  if (snapshot.permissions.some((p) => p.id === refId)) return `/permission/${refId}`;
  if (snapshot.agents.some((a) => a.id === refId)) return `/agent/${refId}`;
  if (hostById(snapshot, refId)) return '/settings/hosts';
  return undefined;
}

export default function DashboardScreen() {
  useScheme();
  const snapshot = useSnapshot();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const now = useNow(1000);
  const query = useAppStore((s) => s.homeQuery);
  const setQuery = useAppStore((s) => s.setQuery);
  const connection = useAppStore((s) => s.connection);
  const live = useLiveEnabled();

  const pending = pendingPermissions(snapshot, now);
  const pc = useTheComputer();
  const { accounts } = useAccounts();
  // an account of an agent that is not listed would leave an empty card
  const limits = accounts.filter((a) => a.limits.length && agentById(snapshot, a.agentId));
  const recent = [...snapshot.sessions].sort(byActivity);

  const searching = query.trim().length > 0;
  const foundAgents = searching ? searchAgents(snapshot, query) : [];
  const foundSessions = searching ? searchSessions(snapshot, query, 'all') : [];

  // the dot says how it is, the name says which one; the line below the header explains a problem
  const where =
    connection === 'connected' ? pc : connection === 'denied' ? `Not allowed on ${pc}` : `Connecting to ${pc}…`;

  const header = (
    <View style={styles.headerBlock}>
      <View style={[styles.headerContent, { paddingTop: insets.top + spacing.sm }]}>
        <View style={styles.headerTop}>
          <View style={styles.headerStatus}>
            <Wordmark size={15} color={colors.onPanel} />
            {/* the demo is connected to nothing: it must not say so */}
            {transportKind() === 'mock' ? null : (
              <ComputerSwitch label={starting(where)} inverse />
            )}
            <SimulationBadge inverse />
          </View>
          <Pressable
            onPress={() => router.push('/profile')}
            focusable
            accessible
            accessibilityRole="button"
            accessibilityLabel="Open profile"
            style={({ pressed }) => pressed && { opacity: 0.7 }}
          >
            <Avatar size={36} />
          </Pressable>
        </View>
        <SearchField
          value={query}
          onChangeText={(v) => setQuery('homeQuery', v)}
          placeholder="Search agents and sessions…"
          onDark
        />
      </View>
      <View style={styles.headerWave}>
        <BlackShape variant="header" />
      </View>
    </View>
  );

  return (
    <Screen
      safeTop={false}
      header={header}
      bottomInset={TAB_BAR_HEIGHT}
      contentStyle={{ gap: spacing.xxl }}
    >
      <LightStatusBar />
      {searching ? (
        <View style={{ gap: spacing.xl }}>
          <SectionTitle>Results</SectionTitle>
          {foundAgents.length === 0 && foundSessions.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text variant="sm" color={colors.text2} center>
                Nothing matches “{query.trim()}”.
              </Text>
              <Button
                label="Clear search"
                variant="secondary"
                size="sm"
                fullWidth={false}
                onPress={() => setQuery('homeQuery', '')}
              />
            </View>
          ) : (
            <>
              {foundAgents.slice(0, 5).map((a) => (
                <AgentCard
                  key={a.id}
                  agent={a}
                  host={hostById(snapshot, a.hostId)}
                  activeCount={activeSessions(snapshot, a.id).length}
                  totalCount={snapshot.sessions.filter((s) => s.agentId === a.id).length}
                  onPress={() => router.push(`/agent/${a.id}`)}
                />
              ))}
              {foundSessions.slice(0, 5).map((s) => (
                <SessionRow
                  key={s.id}
                  session={s}
                  agent={agentById(snapshot, s.agentId)}
                  host={hostById(snapshot, s.hostId)}
                  onPress={() => router.push(`/session/${s.id}`)}
                />
              ))}
            </>
          )}
        </View>
      ) : (
        <>
          {/* what waits for an answer comes before everything else */}
          {pending.length > 0 ? (
            <View style={{ gap: spacing.md }}>
              <SectionTitle actionLabel="Review all" onAction={() => router.push('/approvals')}>
                Waiting for you
              </SectionTitle>
              {pending.slice(0, 3).map((p) => (
                <PermissionCard
                  key={p.id}
                  now={now}
                  permission={p}
                  agent={agentById(snapshot, p.agentId)}
                  host={hostById(snapshot, p.hostId)}
                  onPress={() => router.push(permissionHref(snapshot, p, live))}
                />
              ))}
            </View>
          ) : null}

          <OthersWaiting />

          {/* sessions: what the app is opened for */}
          <View style={{ gap: spacing.md }}>
            <SectionTitle
              actionLabel={recent.length > 0 ? 'See all' : undefined}
              onAction={() => router.push('/sessions')}
            >
              Sessions
            </SectionTitle>
            {recent.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text variant="sm" color={colors.text2} center>
                  No sessions yet. Start one here, or on {pc}.
                </Text>
              </View>
            ) : (
              recent.slice(0, 5).map((s) => (
                <SessionRow
                  key={s.id}
                  session={s}
                  agent={agentById(snapshot, s.agentId)}
                  host={hostById(snapshot, s.hostId)}
                  onPress={() => router.push(`/session/${s.id}`)}
                />
              ))
            )}
            <Button
              label="New task"
              icon="arrow-right"
              onPress={() => router.push('/new-task')}
              accessibilityLabel="Start a new task"
            />
          </View>

          {/* how much of each limit is left */}
          {limits.length ? (
            <View style={{ gap: spacing.md }}>
              <SectionTitle actionLabel="Details" onAction={() => router.push('/accounts')}>
                Limits
              </SectionTitle>
              <Card onPress={() => router.push('/accounts')} accessibilityLabel="Accounts and limits">
                <LimitGlance agents={snapshot.agents} accounts={limits} now={now} />
              </Card>
            </View>
          ) : null}

          {/* agents */}
          <View style={{ gap: spacing.md }}>
            <SectionTitle actionLabel="See all" onAction={() => router.push('/agents')}>
              Agents
            </SectionTitle>
            {snapshot.agents.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text variant="sm" color={colors.text2} center>
                  No agents yet. Connect your computer to see them.
                </Text>
              </View>
            ) : (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: spacing.md, paddingRight: spacing.xl }}
              >
                {snapshot.agents.map((a) => (
                  <AgentCard
                    key={a.id}
                    variant="tile"
                    agent={a}
                    host={hostById(snapshot, a.hostId)}
                    activeCount={activeSessions(snapshot, a.id).length}
                    totalCount={snapshot.sessions.filter((s) => s.agentId === a.id).length}
                    onPress={() => router.push(`/agent/${a.id}`)}
                  />
                ))}
              </ScrollView>
            )}
          </View>

          {/* recent activity */}
          <View style={{ gap: spacing.xs }}>
            <SectionTitle>Recent activity</SectionTitle>
            <View style={styles.activityCard}>
              {recentActivity(snapshot, 6).map((e, i, arr) => (
                <View key={e.id} style={i < arr.length - 1 ? styles.activityDivider : undefined}>
                  <ActivityRow
                    event={e}
                    time={relativeTime(e.ts, now)}
                    onPress={
                      routeForRef(snapshot, e.refId)
                        ? () => router.push(routeForRef(snapshot, e.refId) as string)
                        : undefined
                    }
                  />
                </View>
              ))}
              {snapshot.activity.length === 0 ? (
                <Text variant="sm" color={colors.text2} style={{ paddingVertical: spacing.md }}>
                  Activity from your agents will show up here.
                </Text>
              ) : null}
            </View>
          </View>

        </>
      )}
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  headerBlock: { backgroundColor: colors.white },
  headerContent: {
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.sm,
    gap: spacing.md,
    backgroundColor: colors.panel,
  },
  headerStatus: { gap: spacing.sm, flexShrink: 1, alignItems: 'flex-start' },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerWave: { height: 26, overflow: 'hidden', backgroundColor: colors.white },

  emptyBox: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    backgroundColor: colors.surface2,
    padding: spacing.lg,
    gap: spacing.md,
    alignItems: 'center',
  },
  activityCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    backgroundColor: colors.white,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
  },
  activityDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
}));
