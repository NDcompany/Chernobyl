/**
 * Agent details — dark header slab with identity, then its sessions, its
 * folders and the activity of this agent.
 */
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { colors, spacing, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore } from '@/store/appStore';
import { useSnapshot } from '@/data/state';
import { useWorkspaceEnabled } from '@/data/workspace';
import { useTerminalEnabled } from '@/data/terminal';
import {
  activityFor,
  agentById,
  hostById,
  byActivity,
  sessionsForAgent,
} from '@/data/selectors';
import { agentStatusLabel, agentTone, relativeTime } from '@/utils/format';
import { useNow } from '@/hooks/useReducedMotion';
import { Button, SimulatedTag, StatusDot, Text } from '@/ui/primitives';
import { Screen, Card, EmptyState, PageHeader, LightStatusBar } from '@/ui/surface';
import { ActivityRow, SessionRow } from '@/ui/lists';
import { AgentIcon, BlackShape } from '@/ui/graphics';

export default function AgentDetailScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  const { id } = useLocalSearchParams<{ id: string }>();
  const snapshot = useSnapshot();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const now = useNow(30_000);
  const workspaceOn = useWorkspaceEnabled();
  const terminalOn = useTerminalEnabled();
  const setSessionAgent = useAppStore((s) => s.setSessionAgent);

  if (!authed) return <Redirect href="/sign-in" />;

  const agent = agentById(snapshot, String(id));
  const host = agent ? hostById(snapshot, agent.hostId) : undefined;
  const sessions = agent ? sessionsForAgent(snapshot, agent.id).sort(byActivity) : [];
  const activity = agent
    ? activityFor(snapshot, new Set([agent.id, ...sessions.map((s) => s.id)]))
    : [];

  const seeAll = () => {
    if (agent) setSessionAgent(agent.kind);
    router.push('/sessions');
  };

  const header = agent ? (
    <View style={styles.headerBlock}>
      <View style={[styles.headerContent, { paddingTop: insets.top + spacing.sm }]}>
        <View style={styles.headerRow}>
          <Button
            label="Back"
            variant="primary"
            size="sm"
            fullWidth={false}
            ringColor={colors.onPanel}
            style={styles.backBtn}
            onPress={() => router.back()}
            accessibilityLabel="Go back"
          />
        </View>
        <View style={styles.identity}>
          <AgentIcon kind={agent.kind} size={56} variant="outline" />
          <View style={{ flex: 1, gap: 4 }}>
            <Text variant="h2" color={colors.onPanel} numberOfLines={1}>
              {agent.name}
            </Text>
            <View style={styles.identityMeta}>
              <StatusDot tone={agentTone(agent.state)} label={agentStatusLabel(agent.state)} inverse />
              <Text variant="xs" color={colors.onPanel2} numberOfLines={1}>
                {host?.name ?? 'unknown computer'}
              </Text>
              {agent.simulated || host?.simulated ? <SimulatedTag /> : null}
            </View>
          </View>
        </View>
      </View>
      <View style={styles.headerWave}>
        <BlackShape variant="detail" />
      </View>
    </View>
  ) : undefined;

  if (!agent) {
    return (
      <Screen header={<PageHeader title="Agent" />}>
        <EmptyState
          icon="bot"
          title="Agent not found"
          caption="It may have been removed from the computer since you opened this link."
          actionLabel="Back"
          onAction={() => (router.canGoBack() ? router.back() : router.replace('/agents'))}
        />
      </Screen>
    );
  }

  return (
    <Screen safeTop={false} header={header}>
      <LightStatusBar />

      <View style={{ gap: spacing.md }}>
        <Text variant="eyebrow" color={colors.text3} accessibilityRole="header">
          Sessions
        </Text>
        {sessions.length === 0 ? (
          <Card>
            <Text variant="sm" color={colors.text2}>
              No sessions yet for this agent.
            </Text>
          </Card>
        ) : (
          sessions.slice(0, 4).map((s) => (
            <SessionRow
              key={s.id}
              session={s}
              agent={agent}
              host={host}
              onPress={() => router.push(`/session/${s.id}`)}
            />
          ))
        )}
        {sessions.length > 4 ? (
          <Button label="See all sessions" variant="secondary" onPress={seeAll} />
        ) : null}
      </View>

      <Button
        label="New task"
        icon="arrow-right"
        disabled={!agent.acceptsNewSession}
        onPress={() => router.push(`/new-task?agent=${agent.id}`)}
        accessibilityLabel={`Start a session with ${agent.name}`}
      />
      {!agent.acceptsNewSession ? (
        <Text variant="xs" color={colors.text3} center>
          This agent is not accepting new sessions right now.
        </Text>
      ) : null}

      {/* ADR-016: review and ship the agent's work in its allow-listed folders */}
      {workspaceOn && agent.live?.workspaces?.length ? (
        <View style={{ gap: spacing.md }}>
          <Text variant="eyebrow" color={colors.text3} accessibilityRole="header">
            Folders
          </Text>
          {agent.live.workspaces.map((w) => (
            <Card key={w.id} style={{ gap: spacing.sm }}>
              <View style={{ gap: 2 }}>
                <Text variant="bodyStrong">{w.label}</Text>
                <Text variant="mono" color={colors.text3} numberOfLines={1}>
                  {w.path}
                </Text>
              </View>
              <View style={styles.chips}>
                <Button
                  label="Files"
                  icon="folder"
                  variant="secondary"
                  size="sm"
                  fullWidth={false}
                  onPress={() => router.push({ pathname: '/files/[workspace]', params: { workspace: w.id } })}
                  accessibilityLabel={`Browse the files of ${w.label}`}
                />
                <Button
                  label="Changes"
                  icon="diff"
                  variant="secondary"
                  size="sm"
                  fullWidth={false}
                  onPress={() => router.push({ pathname: '/changes/[workspace]', params: { workspace: w.id } })}
                  accessibilityLabel={`Review the git changes of ${w.label}`}
                />
                {terminalOn ? (
                  <Button
                    label="Terminal"
                    icon="terminal"
                    variant="secondary"
                    size="sm"
                    fullWidth={false}
                    onPress={() => router.push({ pathname: '/terminal/[workspace]', params: { workspace: w.id } })}
                    accessibilityLabel={`Run a command in ${w.label}`}
                  />
                ) : null}
              </View>
            </Card>
          ))}
        </View>
      ) : null}

      <View style={{ gap: spacing.xs }}>
        <Text variant="eyebrow" color={colors.text3} accessibilityRole="header">
          Recent activity
        </Text>
        <Card style={{ paddingVertical: spacing.xs }}>
          {activity.length === 0 ? (
            <Text variant="sm" color={colors.text2} style={{ paddingVertical: spacing.md }}>
              Nothing has happened on this agent yet.
            </Text>
          ) : (
            activity.map((e, i) => (
              <View key={e.id} style={i < activity.length - 1 ? styles.divider : undefined}>
                <ActivityRow event={e} time={relativeTime(e.ts, now)} />
              </View>
            ))
          )}
        </Card>
      </View>
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  headerBlock: { backgroundColor: colors.white },
  headerContent: { backgroundColor: colors.panel, paddingBottom: spacing.sm },
  headerWave: { height: 50, overflow: 'hidden', backgroundColor: colors.white },
  headerRow: { flexDirection: 'row', paddingHorizontal: spacing.md },
  backBtn: {
    minHeight: 40,
    borderColor: 'rgba(255,255,255,0.45)',
    backgroundColor: 'transparent',
  },
  identity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
  },
  identityMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
}));
