/**
 * Home dashboard — black flowing header with live status + search, then
 * what waits for an answer, the sessions, the agents, counts and activity.
 */
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import type { Snapshot } from '@chernobyl/protocol';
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
  computers,
  counts,
  hostById,
  pendingPermissions,
  permissionHref,
  recentActivity,
  searchAgents,
  searchSessions,
  sessionById,
} from '@/data/selectors';
import { useNow } from '@/hooks/useReducedMotion';
import { relativeTime, transportStatusLabel, transportTone } from '@/utils/format';
import { Button, SearchField, SectionTitle, StatCard, StatusDot, Text } from '@/ui/primitives';
import { Card, Screen, LightStatusBar, SimulationBadge } from '@/ui/surface';
import { AgentCard, ActivityRow, PermissionCard, SessionRow } from '@/ui/lists';
import { BlackShape, Wordmark } from '@/ui/graphics';
import { Avatar } from '@/ui/avatar';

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

  const c = counts(snapshot, now);
  const pending = pendingPermissions(snapshot, now);
  const waiting = snapshot.sessions.filter((s) => s.status === 'waiting');
  const pcs = computers(snapshot);
  const connectedPcs = pcs.filter((h) => h.status === 'connected').length;
  const offlineHosts = pcs.length - connectedPcs;
  const recent = [...snapshot.sessions].sort(byActivity);
  // the list is the last one received: without a connection nobody knows who is online
  const offlineCaption = connection !== 'connected' ? 'last seen' : offlineHosts > 0 ? `${offlineHosts} offline` : 'all online';
  // ADR-009: a hosts summary built from demo data says so
  const simulatedHosts = pcs.filter((h) => h.simulated).length;
  const hostsCaption =
    simulatedHosts === 0
      ? offlineCaption
      : `${simulatedHosts === pcs.length ? 'Simulated' : `${simulatedHosts} simulated`} · ${offlineCaption}`;

  const searching = query.trim().length > 0;
  const foundAgents = searching ? searchAgents(snapshot, query) : [];
  const foundSessions = searching ? searchSessions(snapshot, query, 'all') : [];

  // every transport state gets its own truthful label: a denied credential
  // must never read as "Connecting…" (section 9)
  const connectionLabel =
    connection === 'connected'
      ? 'Connected to your computer'
      : connection === 'denied'
        ? 'Not allowed. Scan a new code'
        : transportStatusLabel(connection);
  const connectionTone = transportTone(connection);
  // a short drop heals by itself; after 15 s say what the person can do about it
  const trying = connection === 'connecting' || connection === 'handshaking' || connection === 'reconnecting';
  const [unreachable, setUnreachable] = useState(false);
  useEffect(() => {
    if (!trying) return;
    const id = setTimeout(() => setUnreachable(true), 15_000);
    return () => {
      clearTimeout(id);
      setUnreachable(false);
    };
  }, [trying]);

  const header = (
    <View style={styles.headerBlock}>
      <View style={[styles.headerContent, { paddingTop: insets.top + spacing.md }]}>
        <View style={styles.headerTop}>
          <View style={styles.headerStatus}>
            {/* the demo is connected to nothing: it must not say so */}
            {transportKind() === 'mock' ? null : (
              <StatusDot tone={connectionTone} label={connectionLabel} inverse />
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
            <Avatar size={34} />
          </Pressable>
        </View>
        <Wordmark size={16} color={colors.onPanel} />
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
          {unreachable ? (
            <Card style={{ gap: spacing.xs }}>
              <Text variant="smStrong" accessibilityRole="alert">
                Can&apos;t reach your computer
              </Text>
              <Text variant="sm" color={colors.text2}>
                Check that it is on, not asleep and online, and that CHERNOBYL is open there. This
                phone keeps trying and connects by itself.
              </Text>
            </Card>
          ) : null}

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
                  No sessions yet. Start one here, or on your computer.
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

          {/* active agents */}
          <View style={{ gap: spacing.md }}>
            <SectionTitle actionLabel="See all" onAction={() => router.push('/agents')}>
              Active agents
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

          {/* overview */}
          <View style={{ gap: spacing.md }}>
            <SectionTitle>Overview</SectionTitle>
            <View style={styles.statGrid}>
              <StatCard
                style={styles.statCell}
                label="Computers"
                value={String(connectedPcs)}
                caption={hostsCaption}
                onPress={() => router.push('/settings/hosts')}
              />
              <StatCard
                style={styles.statCell}
                label="Active agents"
                value={String(c.agents)}
                caption={`${snapshot.agents.length} total`}
                onPress={() => router.push('/agents')}
              />
              <StatCard
                style={styles.statCell}
                label="Running sessions"
                value={String(c.running)}
                caption={waiting.length > 0 ? `${waiting.length} waiting` : 'nothing waiting'}
                onPress={() => router.push('/sessions')}
              />
              <StatCard
                style={styles.statCell}
                label="Pending approvals"
                value={String(c.pending)}
                caption={c.pending > 0 ? 'needs your review' : 'all clear'}
                onPress={() => router.push('/approvals')}
              />
            </View>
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
    paddingBottom: spacing.lg,
    gap: spacing.lg,
    backgroundColor: colors.panel,
  },
  headerStatus: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 1 },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerWave: { height: 54, overflow: 'hidden', backgroundColor: colors.white },

  statGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  statCell: { flexGrow: 1, minWidth: '45%' },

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
