/**
 * Permission request — exact command, args, path, risk and honest scope
 * explanations. A record with `options` gets exactly those buttons (the same
 * InlineApproval as the conversation: labels verbatim, ADR-015/018); a legacy
 * record gets Allow / Deny, and allowing for the whole session goes
 * through a confirmation (never for a PC-session request).
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import type { PermissionDecision } from '@chernobyl/protocol';
import { isStalePermission } from '@chernobyl/protocol';
import { colors, spacing, radii, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore } from '@/store/appStore';
import { useSnapshot } from '@/data/state';
import { useCommands, commands } from '@/data/commands';
import { useTheComputer } from '@/data/computer';
import { agentById, hostById, permissionById, sessionById } from '@/data/selectors';
import { useNow } from '@/hooks/useReducedMotion';
import { countdown, relativeTime } from '@/utils/format';
import { answerWord } from '@/utils/alerts';
import { Button, DemoTag, RiskBadge, Text } from '@/ui/primitives';
import { Screen, PageHeader, Card, ConfirmModal, EmptyState } from '@/ui/surface';
import { MonoBlock } from '@/ui/lists';
import { AgentIcon } from '@/ui/graphics';
import { Icon } from '@/ui/icons';
import { InlineApproval, type ApprovalDecision } from '@/ui/transcript';

export default function PermissionScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  const { id } = useLocalSearchParams<{ id: string }>();
  const snapshot = useSnapshot();
  const router = useRouter();
  const now = useNow(1000);
  const send = useCommands();
  const [confirmSession, setConfirmSession] = useState(false);
  const [busy, setBusy] = useState<'once' | 'reject' | 'scope' | null>(null);
  const commandStates = useAppStore((s) => s.commandStates);

  const permission = permissionById(snapshot, String(id));
  const pc = useTheComputer(permission?.hostId);
  const connected = useAppStore((s) => s.connection === 'connected');

  if (!authed) return <Redirect href="/sign-in" />;

  if (!permission) {
    return (
      <Screen header={<PageHeader title="Request" />}>
        <EmptyState
          icon="shield-check"
          title={connected ? 'Request not found' : `Connecting to ${pc}…`}
          caption={connected ? 'It is answered or gone by now.' : 'The request opens as soon as it answers.'}
          actionLabel="Back to approvals"
          onAction={() => (router.canGoBack() ? router.back() : router.replace('/approvals'))}
        />
      </Screen>
    );
  }

  const agent = agentById(snapshot, permission.agentId);
  const host = hostById(snapshot, permission.hostId);
  const session = sessionById(snapshot, permission.sessionId);

  const unknownCommand = Object.values(commandStates).find(
    (c) => c.permissionId === permission.id && c.state === 'unknown',
  );
  const isUnknown = Boolean(unknownCommand);

  const decided = permission.status === 'approved' || permission.status === 'rejected';
  const livePending = permission.status === 'pending' && !isStalePermission(permission, now);
  // expired, answered at the computer or withdrawn: it takes no answer any more
  const closed = !decided && !livePending;

  const decide = (decision: PermissionDecision, key: 'once' | 'reject' | 'scope') => {
    setBusy(key);
    void (async () => {
      const ack = await send(
        commands.approve(permission.id, decision, permission.revision),
        answerWord(decision, permission.detail?.kind),
      );
      setBusy(null);
      if (ack?.ok) {
        if (router.canGoBack()) router.back();
        else router.replace('/approvals');
      }
    })();
  };

  const leave = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/approvals');
  };

  // the record's own options (ADR-015 §4.5): sent with the chosen optionId
  const hasOptions = Boolean(permission.options?.length);
  const decideOption = async ({ permissionId, decision, revision, ...extra }: ApprovalDecision) => {
    const ack = await send(
      commands.approve(permissionId, decision, revision, extra),
      answerWord(decision, permission.detail?.kind),
    );
    if (ack?.ok) leave();
  };
  const offerSession =
    !permission.fromPc && !hasOptions && permission.supportedDecisions.includes('approve-session');

  return (
    <Screen
      header={
        <PageHeader
          title="Request"
          subtitle={`${pc} · ${relativeTime(permission.requestedAt, now)}`}
        />
      }
      // always on screen: an answer must not need a scroll
      footer={
        livePending && !hasOptions ? (
          <View style={styles.decision}>
            <Button
              label="Allow"
              icon="check"
              fullWidth={false}
              style={{ flex: 1 }}
              loading={busy === 'once'}
              disabled={busy !== null || isUnknown}
              onPress={() => decide('approve-once', 'once')}
            />
            <Button
              label="Deny"
              variant="secondary"
              icon="x"
              fullWidth={false}
              style={{ flex: 1 }}
              loading={busy === 'reject'}
              disabled={busy !== null || isUnknown}
              onPress={() => decide('reject', 'reject')}
            />
          </View>
        ) : undefined
      }
    >
      {/* identity */}
      <Card style={styles.head}>
        <AgentIcon kind={agent?.kind ?? 'custom'} size={44} variant="outline" />
        <View style={{ flex: 1, gap: 3 }}>
          <Text variant="h3" numberOfLines={2}>
            {permission.title}
          </Text>
          <Text variant="xs" color={colors.text2} numberOfLines={2}>
            {[agent?.name ?? 'Agent', session?.title].filter(Boolean).join(' · ')}
          </Text>
          <View style={styles.badges}>
            <RiskBadge risk={permission.risk} />
            {agent?.simulated || host?.simulated ? <DemoTag /> : null}
          </View>
        </View>
      </Card>

      {/* the runtime's own choices show the request themselves, buttons included */}
      {livePending && hasOptions ? (
        <Card>
          <InlineApproval permission={permission} onDecide={decideOption} agentKind={agent?.kind} />
        </Card>
      ) : null}

      {/* context + exact command */}
      {livePending && hasOptions ? null : (
      <Card style={{ gap: spacing.md }}>
        <View style={{ gap: 4 }}>
          <Text variant="eyebrow" color={colors.text3} accessibilityRole="header">
            Why it asks
          </Text>
          <Text variant="sm" color={colors.text}>
            {permission.context}
          </Text>
        </View>
        <MonoBlock text={permission.command} />
        {permission.args.length > 0 ? (
          <View style={{ gap: 4 }}>
            <Text variant="eyebrow" color={colors.text3} accessibilityRole="header">
              Arguments
            </Text>
            <Text variant="mono" color={colors.text2} selectable>
              {permission.args.join('  ')}
            </Text>
          </View>
        ) : null}
        {permission.directory ? (
          <View style={styles.pathRow}>
            <Icon name="folder" size={14} color={colors.text3} />
            <Text variant="mono" color={colors.text2} numberOfLines={2} ellipsizeMode="head" style={{ flex: 1 }} selectable>
              {permission.directory}
            </Text>
          </View>
        ) : null}
        {livePending ? (
          <View style={styles.expiryRow}>
            <Icon name="clock" size={14} color={colors.text3} />
            <Text variant="xs" color={colors.text2}>
              {countdown(permission.expiresAt, now)}
            </Text>
          </View>
        ) : null}
      </Card>
      )}

      {decided ? (
        <Card style={[styles.decidedBox, { borderColor: permission.status === 'approved' ? colors.success : colors.error }]}>
          <Text variant="bodyStrong" color={permission.status === 'approved' ? colors.success : colors.error}>
            {permission.status === 'approved'
              ? permission.decision === 'approve-session'
                ? 'Allowed for this session'
                : 'Allowed once'
              : 'Denied'}
          </Text>
          <Text variant="sm" color={colors.text2}>
            {`${permission.status === 'approved' ? 'It went ahead' : 'It did not run'}${permission.decidedAt ? `, ${relativeTime(permission.decidedAt, now)}` : ''}.${permission.decidedBy ? ` Answered on ${permission.decidedBy}.` : ''}`}
          </Text>
          <Button label="Back to approvals" variant="secondary" onPress={leave} />
        </Card>
      ) : null}

      {closed ? (
        <Card style={styles.decidedBox}>
          <Text variant="bodyStrong">No answer needed any more</Text>
          <Text variant="sm" color={colors.text2}>
            {permission.status === 'stale'
              ? `It was answered on ${pc}, or the agent took it back.`
              : 'The time to answer ran out. The agent asks again if it still needs this.'}
          </Text>
          <Button label="Back to approvals" variant="secondary" onPress={leave} />
        </Card>
      ) : null}

      {isUnknown && !decided ? (
        <Card style={[styles.decidedBox, { borderColor: colors.warning }]}>
          <Text variant="bodyStrong" color={colors.warning}>
            Not sure it worked
          </Text>
          <Text variant="sm" color={colors.text2}>
            The connection dropped before {pc} replied. This page shows what happened once it is back.
          </Text>
        </Card>
      ) : null}

      {livePending && !hasOptions ? (
        <>
          {/* separate, deliberately-not-primary persistent scope action */}
          {offerSession ? (
            <Card style={styles.persistent}>
              <View style={styles.scopeRow}>
                <Icon name="shield-check" size={16} color={colors.warning} />
                <Text variant="sm" color={colors.text2} style={{ flex: 1 }}>
                  Or allow it for the whole session: the same command then runs without asking until the session ends.
                </Text>
              </View>
              <Button
                label="Allow for this session"
                variant="secondary"
                loading={busy === 'scope'}
                disabled={busy !== null || isUnknown}
                onPress={() => setConfirmSession(true)}
                accessibilityLabel="Allow this for the whole session"
              />
            </Card>
          ) : null}
        </>
      ) : null}

      {livePending && hasOptions ? (
        <Text variant="xs" color={colors.text2} center>
          {countdown(permission.expiresAt, now)}
        </Text>
      ) : null}

      <ConfirmModal
        visible={confirmSession}
        title="Allow for the whole session?"
        message={`It may repeat “${permission.command}” without asking again until ${session ? session.title : 'the session'} ends.`}
        note="The same command may then run again and again."
        confirmLabel="Allow for this session"
        cancelLabel="Cancel"
        busy={busy === 'scope'}
        onConfirm={() => {
          setConfirmSession(false);
          decide('approve-session', 'scope');
        }}
        onCancel={() => setConfirmSession(false)}
      />
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  pathRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  decision: { flexDirection: 'row', gap: spacing.md },
  expiryRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: 2 },
  scopeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  decidedBox: { gap: spacing.sm, borderWidth: 1.5, borderRadius: radii.md },
  persistent: { gap: spacing.md, borderStyle: 'dashed' },
}));
