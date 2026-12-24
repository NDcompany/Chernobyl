/**
 * Agent details — one dark header row, then its sessions, its
 * folders and the activity of this agent.
 */
import { StyleSheet, View } from 'react-native';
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
import { agentBadge, relativeTime } from '@/utils/format';
import { useAccounts } from '@/data/accounts';
import { useTheComputer } from '@/data/computer';
import { useNow } from '@/hooks/useReducedMotion';
import { Badge, Button, DemoTag, SectionTitle, Text } from '@/ui/primitives';
import { LimitRow } from '@/ui/limits';
import { Screen, Card, EmptyState, PageHeader, SessionHeader, LightStatusBar } from '@/ui/surface';
import { ActivityRow, SessionRow } from '@/ui/lists';
import { AgentMark } from '@/ui/agentMark';

export default function AgentDetailScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  const { id } = useLocalSearchParams<{ id: string }>();
  const snapshot = useSnapshot();
  const router = useRouter();
  const now = useNow(30_000);
  const workspaceOn = useWorkspaceEnabled();
  const terminalOn = useTerminalEnabled();
  const setSessionAgent = useAppStore((s) => s.setSessionAgent);
  const { accounts } = useAccounts();

  const agent = agentById(snapshot, String(id));
  const host = agent ? hostById(snapshot, agent.hostId) : undefined;
  const pc = useTheComputer(agent?.hostId);

  if (!authed) return <Redirect href="/sign-in" />;

  const account = accounts.find((a) => a.agentId === agent?.id);
  const sessions = agent ? sessionsForAgent(snapshot, agent.id).sort(byActivity) : [];
  const activity = agent
    ? activityFor(snapshot, new Set([agent.id, ...sessions.map((s) => s.id)]))
    : [];

  const seeAll = () => {
    if (agent) setSessionAgent(agent.kind);
    router.push('/sessions');
  };

  const header = agent ? (
    <SessionHeader
      title={agent.name}
      subtitle={pc}
      subtitleIcon={<AgentMark kind={agent.kind} size={14} />}
      status={<Badge {...agentBadge(agent.state, sessions.some((s) => s.status === 'waiting'))} inverse />}
    />
  ) : undefined;

  if (!agent) {
    return (
      <Screen header={<PageHeader title="Agent" />}>
        <EmptyState
          icon="bot"
          title="Agent not found"
          caption="It may be gone from the computer by now."
          actionLabel="Back"
          onAction={() => (router.canGoBack() ? router.back() : router.replace('/agents'))}
        />
      </Screen>
    );
  }

  return (
    <Screen safeTop={false} header={header}>
      <LightStatusBar />
      {agent.simulated || host?.simulated ? <DemoTag /> : null}

      {account?.limits.length ? (
        <View style={{ gap: spacing.md }}>
          <SectionTitle actionLabel="Account" onAction={() => router.push('/accounts')}>
            Limits
          </SectionTitle>
          <Card style={{ gap: spacing.md }}>
            {account.limits.map((l) => (
              <LimitRow key={l.label} limit={l} now={now} />
            ))}
          </Card>
        </View>
      ) : null}

      <View style={{ gap: spacing.md }}>
        <SectionTitle>Sessions</SectionTitle>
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
              hideAgent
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
        <Text variant="xs" color={colors.text2} center>
          {agent.state === 'offline' ? `It is not running on ${pc} right now.` : 'It takes no new tasks right now.'}
        </Text>
      ) : null}

      {/* ADR-016: review and ship the agent's work in its allow-listed folders */}
      {workspaceOn && agent.live?.workspaces?.length ? (
        <View style={{ gap: spacing.md }}>
          <SectionTitle>Folders</SectionTitle>
          {agent.live.workspaces.map((w) => (
            <Card key={w.id} style={{ gap: spacing.sm }}>
              <View style={{ gap: 2 }}>
                <Text variant="bodyStrong">{w.label}</Text>
                <Text variant="mono" color={colors.text2} numberOfLines={1} ellipsizeMode="head">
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
                  accessibilityLabel={`See what changed in ${w.label}`}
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
        <SectionTitle>Recent activity</SectionTitle>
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
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
}));
