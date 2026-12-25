/**
 * Accounts and limits (ADR-027): who each agent on the computer is signed in as,
 * its plan, and how much of each limit is left.
 */
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Redirect } from 'expo-router';
import type { Agent } from '@chernobyl/protocol';
import { colors, spacing, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore } from '@/store/appStore';
import { useAccounts } from '@/data/accounts';
import { starting, useTheComputer } from '@/data/computer';
import { useWhichComputer } from '@/ui/computers';
import { computers, hostById } from '@/data/selectors';
import { useSnapshot } from '@/data/state';
import { transportKind } from '@/data/transport';
import { useNow } from '@/hooks/useReducedMotion';
import { relativeTime } from '@/utils/format';
import { Button, Text } from '@/ui/primitives';
import { Card, EmptyState, PageHeader, Screen } from '@/ui/surface';
import { AgentIcon } from '@/ui/graphics';
import { Icon } from '@/ui/icons';
import { LimitRow } from '@/ui/limits';

/** What to say about an agent that reports nothing. */
function nothing(agent: Agent): string {
  return agent.kind === 'opencode'
    ? 'OpenCode uses your own keys and models, so there is no account or limit to show.'
    : 'It did not say who it is signed in as.';
}

export default function AccountsScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  const connected = useAppStore((s) => s.connection === 'connected');
  const snapshot = useSnapshot();
  const { offered, accounts, loading, error, refresh, switching, use } = useAccounts();
  const pc = useTheComputer();
  const which = useWhichComputer();
  const now = useNow(30_000);
  if (!authed) return <Redirect href="/sign-in" />;

  const many = computers(snapshot).length > 1;
  const asOf = Math.max(0, ...accounts.map((a) => a.asOf));
  const demo = transportKind() === 'mock';

  return (
    <Screen header={<PageHeader title="Accounts and limits" subtitle={which} />}>
      {demo || (!offered && connected) ? (
        <EmptyState
          icon="gauge"
          title={demo ? 'Not in the demo' : `Update CHERNOBYL on ${pc}`}
          caption={
            demo
              ? 'Connect your computer to see the account of each agent and how much of its limits is left.'
              : 'The version there cannot tell this phone about accounts yet.'
          }
        />
      ) : accounts.length === 0 && (loading || !connected) ? (
        <View style={styles.waiting}>
          <ActivityIndicator color={colors.black} />
          <Text variant="sm" color={colors.text2} center>
            {connected ? 'Asking each agent. This takes a few seconds.' : `Waiting for ${pc}.`}
          </Text>
        </View>
      ) : (
        <>
          {error ? (
            <Text variant="sm" color={colors.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          {snapshot.agents.map((agent) => {
            const a = accounts.find((x) => x.agentId === agent.id);
            const who = [a?.email, a?.organization].filter(Boolean).join('\n');
            const where = many ? hostById(snapshot, agent.hostId)?.name : undefined;
            return (
              <Card key={agent.id} style={styles.card}>
                <View style={styles.head}>
                  <AgentIcon kind={agent.kind} size={40} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="bodyStrong">{agent.name}</Text>
                    {a?.plan || where ? (
                      <Text variant="xs" color={colors.text2}>
                        {[a?.plan, where].filter(Boolean).join(' · ')}
                      </Text>
                    ) : null}
                  </View>
                </View>
                {who ? (
                  <Text variant="sm" color={colors.text2} selectable>
                    {who}
                  </Text>
                ) : null}
                {a?.limits.map((l) => <LimitRow key={l.label} limit={l} now={now} />)}
                {a?.error ? (
                  <Text variant="sm" color={colors.text2}>
                    {a.error}
                  </Text>
                ) : who || a?.limits.length ? null : (
                  <Text variant="sm" color={colors.text2}>
                    {nothing(agent)}
                  </Text>
                )}
                {a?.signIns ? (
                  <View style={styles.signIns} accessibilityRole="radiogroup">
                    {a.signIns.map((s) => (
                      <Pressable
                        key={s.id}
                        onPress={() => (s.active ? undefined : use(agent.id, s.id))}
                        disabled={!connected || switching !== undefined}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: s.active, busy: switching === s.id }}
                        accessibilityLabel={s.name}
                        style={({ pressed }) => [styles.signIn, pressed && { opacity: 0.6 }]}
                      >
                        <Text variant="bodyStrong" style={{ flex: 1 }}>
                          {s.name}
                        </Text>
                        {switching === s.id ? (
                          <ActivityIndicator color={colors.black} />
                        ) : s.active ? (
                          <Icon name="check" size={18} color={colors.black} />
                        ) : null}
                      </Pressable>
                    ))}
                    <Text variant="xs" color={colors.text2}>
                      {a.signIns.length > 1
                        ? `Tap an account to use it on ${pc} from now on.`
                        : `More than one account? Add it in CHERNOBYL on ${pc}, under Settings. Then you can switch here.`}
                    </Text>
                  </View>
                ) : null}
              </Card>
            );
          })}
          <Button
            label={loading ? 'Asking…' : 'Check again'}
            icon="refresh"
            variant="secondary"
            loading={loading}
            disabled={!connected}
            onPress={refresh}
          />
          <Text variant="xs" color={colors.text2} center>
            {asOf ? `Checked ${relativeTime(asOf, now)}. ` : ''}
            {starting(pc)} asks each agent and sends the answer straight to this phone.
          </Text>
        </>
      )}
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  waiting: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.huge },
  card: { gap: spacing.md },
  signIns: { gap: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: spacing.sm },
  signIn: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.md },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
}));
