/**
 * Session workspace. A transcript session on a host that speaks ADR-015
 * (`hello_ack.features` has transcript.v1) opens as the live conversation:
 * streaming transcript, approvals inside the tool cards, follow-ups while the
 * agent works, Stop, and one menu for the rest. Every other session keeps
 * the classic view: output, file changes and activity, with the prompt
 * composer and interrupt control pinned to the bottom.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, View } from 'react-native';
import type { ScrollViewInstance } from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import type { Agent, Host, Session, TranscriptItem } from '@chernobyl/protocol';
import { colors, spacing, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore } from '@/store/appStore';
import { useSnapshot } from '@/data/state';
import { useCommands, commands } from '@/data/commands';
import { useLiveEnabled, useLiveSession } from '@/data/live';
import { useAutoApproveEnabled, useWorkspaceEnabled } from '@/data/workspace';
import { contextPercent, modelChoices, modelLabel } from '@/utils/composer';
import { mcpSummary, modeLabel } from '@/utils/transcript';
import { workspaceForProject } from '@/utils/workspace';
import {
  activityFor,
  agentLine,
  agentById,
  hostById,
  pendingPermissions,
  permissionById,
  sessionById,
} from '@/data/selectors';
import { agentKindLabel, relativeTime } from '@/utils/format';
import { useReducedMotion, useNow } from '@/hooks/useReducedMotion';
import { ProgressBar, SimulatedTag, StatusDot, StatusPill, Text } from '@/ui/primitives';
import { Screen, PageHeader, SessionHeader, Card, ConfirmModal, EmptyState, LightStatusBar } from '@/ui/surface';
import {
  ActivityRow,
  FileRow,
  OutputBlock,
  PromptComposer,
  SegmentedTabs,
  Timeline,
} from '@/ui/lists';
import {
  ApproveAllContext,
  McpSheet,
  ModeSheet,
  ModelSheet,
  RenameSheet,
  SessionMenu,
  TranscriptList,
  type ApprovalDecision,
  type SessionMenuItem,
} from '@/ui/transcript';
import { Icon } from '@/ui/icons';
import { AgentMark } from '@/ui/agentMark';

type TabKey = 'output' | 'files' | 'activity';

export default function SessionScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  // `focus`: a tool item to scroll to (Approvals tab and notification deep links)
  const { id, focus } = useLocalSearchParams<{ id: string; focus?: string }>();
  const liveOn = useLiveEnabled();
  const snapshot = useSnapshot();
  const router = useRouter();
  const reduced = useReducedMotion();
  const send = useCommands();
  const now = useNow(30_000);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [tab, setTab] = useState<TabKey>('output');

  const session = sessionById(snapshot, String(id));
  const agent = session ? agentById(snapshot, session.agentId) : undefined;
  const host = session ? hostById(snapshot, session.hostId) : undefined;
  const agentName = agent?.name ?? 'Agent';
  const sessionPermissions = session
    ? snapshot.permissions.filter((p) => p.sessionId === session.id)
    : [];
  const pendingPermission = sessionPermissions.find((p) => p.status === 'pending');
  const activity = session
    ? activityFor(snapshot, new Set([session.id, ...sessionPermissions.map((p) => p.id)]))
    : [];

  const commandStates = useAppStore((s) => s.commandStates);
  const unknownCommand = session
    ? Object.values(commandStates).find(
        (c) => c.sessionId === session.id && c.state === 'unknown',
      )
    : undefined;
  const hasUnknown = Boolean(unknownCommand);

  const outputCount = session?.output.length ?? 0;
  useEffect(() => {
    if (tab !== 'output' || reduced || outputCount === 0) return;
    const t = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    return () => clearTimeout(t);
  }, [outputCount, tab, reduced]);

  if (!authed) return <Redirect href="/sign-in" />;

  if (!session) {
    return (
      <Screen header={<PageHeader title="Session" />}>
        <EmptyState
          icon="layers"
          title="Session not found"
          caption="It may have been removed or the link is outdated."
          actionLabel="Back"
          onAction={() => (router.canGoBack() ? router.back() : router.replace('/sessions'))}
        />
      </Screen>
    );
  }

  if (session.transcript && liveOn) {
    return <ConversationScreen session={session} agent={agent} host={host} focusItemId={focus} />;
  }

  const busy = session.status === 'running' || session.status === 'waiting';

  const header = (
    <SessionHeader
      title={session.title}
      subtitle={agentLine(snapshot, agent, host)}
      subtitleIcon={<AgentMark kind={agent?.kind} size={14} />}
      status={<StatusPill status={session.status} inverse />}
    />
  );

  const tabs = [
    { key: 'output', label: 'Output' },
    { key: 'files', label: 'Files', badge: session.files.length || undefined },
    { key: 'activity', label: 'Activity', badge: activity.length || undefined },
  ];

  return (
    <Screen
      safeTop={false}
      header={header}
      scrollRef={scrollRef}
      footer={
        <PromptComposer
          busy={busy}
          disabled={hasUnknown}
          placeholder={`Message ${agentName}…`}
          hint={
            hasUnknown
              ? 'Not sure it worked. Your computer may have run it'
              : busy
                ? `${agentName} is working…`
                : undefined
          }
          onSubmit={(text) => void send(commands.submitPrompt(session.id, text), 'Prompt sent')}
          onInterrupt={() => void send(commands.interrupt(session.id), 'Session interrupted')}
        />
      }
      contentStyle={{ gap: spacing.xl }}
    >
      <LightStatusBar />

      {/* ADR-009: a session on a demo agent/host never reads as live */}
      {agent?.simulated || host?.simulated ? <SimulatedTag /> : null}

      {pendingPermission ? (
        <Card
          strong
          onPress={() => router.push(`/permission/${pendingPermission.id}`)}
          accessibilityLabel={`Approval needed: ${pendingPermission.title}. Open the request.`}
          style={styles.permBanner}
        >
          <View style={styles.permBannerRow}>
            <Icon name="shield-check" size={20} color={colors.black} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="smStrong">Approval needed</Text>
              <Text variant="xs" color={colors.text2} numberOfLines={1}>
                {pendingPermission.title} — {pendingPermission.command}
              </Text>
            </View>
            <Icon name="chevron-right" size={18} color={colors.text3} />
          </View>
        </Card>
      ) : null}

      {hasUnknown ? <UnknownOutcomeCard /> : null}

      <Card style={{ gap: spacing.sm }}>
        <ProgressBar value={session.progress} tone={session.status === 'completed' ? 'success' : 'dark'} />
        <View style={styles.progressMeta}>
          <Text variant="mono" color={colors.text3} numberOfLines={1} style={{ flex: 1 }}>
            {session.project}
          </Text>
          <Text variant="xs" color={colors.text2}>
            {session.progress}% · {relativeTime(session.lastActivityAt, now)}
          </Text>
        </View>
        {session.timeline.length > 0 ? <Timeline steps={session.timeline} /> : null}
      </Card>

      <SegmentedTabs tabs={tabs} active={tab} onChange={(k) => setTab(k as TabKey)} />

      {tab === 'output' ? (
        <View style={{ gap: spacing.md }}>
          {session.prompt ? (
            <View style={{ gap: 4 }}>
              <Text variant="eyebrow" color={colors.text3}>
                Last prompt
              </Text>
              <Text variant="sm" color={colors.text2}>
                {session.prompt}
              </Text>
            </View>
          ) : null}
          <OutputBlock lines={session.output} />
        </View>
      ) : null}

      {tab === 'files' ? (
        session.files.length === 0 ? (
          <EmptyState
            icon="folder"
            title="No files changed"
            caption="Every file the agent creates, edits or deletes shows up here with its diff counts."
          />
        ) : (
          <Card style={{ paddingVertical: spacing.xs }}>
            {session.files.map((f, i) => (
              <View key={f.path} style={i < session.files.length - 1 ? styles.divider : undefined}>
                <FileRow file={f} />
              </View>
            ))}
          </Card>
        )
      ) : null}

      {tab === 'activity' ? (
        <Card style={{ paddingVertical: spacing.xs }}>
          {activity.length === 0 ? (
            <Text variant="sm" color={colors.text2} style={{ paddingVertical: spacing.md }}>
              No activity recorded for this session yet.
            </Text>
          ) : (
            activity.map((e, i) => (
              <View key={e.id} style={i < activity.length - 1 ? styles.divider : undefined}>
                <ActivityRow event={e} time={relativeTime(e.ts, now)} />
              </View>
            ))
          )}
        </Card>
      ) : null}
    </Screen>
  );
}

/** Mandate section 9: a command whose ack never came stays visibly unresolved. */
function UnknownOutcomeCard() {
  return (
    <Card style={{ borderColor: colors.warning, gap: spacing.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <StatusDot tone="warning" label="Outcome unknown" />
        <Text variant="bodyStrong" color={colors.warning}>
          Not sure it worked. Your computer may have run it
        </Text>
      </View>
      <Text variant="xs" color={colors.text2}>
        The connection dropped before your computer answered. Look at the conversation before you send it again.
      </Text>
    </Card>
  );
}

/** Agent links and sign-in pages open in the phone browser: http(s) only, after the UI's own confirm (T3). */
function openExternal(url: string): void {
  if (/^https?:\/\//i.test(url)) void Linking.openURL(url).catch(() => undefined);
}

interface ConversationProps {
  session: Session;
  agent?: Agent;
  host?: Host;
  /** deep link: the tool card to scroll to */
  focusItemId?: string;
}

/** ADR-015 §5: the live conversation, fed by useLiveSession (same transport stream as the snapshot). */
function ConversationScreen({ session, agent, host, focusItemId }: ConversationProps) {
  useScheme();
  const send = useCommands();
  const snapshot = useSnapshot();
  const now = useNow(30_000);
  const connected = useAppStore((s) => s.connection === 'connected');
  const commandStates = useAppStore((s) => s.commandStates);
  const { view, error } = useLiveSession(session.id);
  const router = useRouter();
  const workspaceOn = useWorkspaceEnabled();
  const autoOn = useAutoApproveEnabled();
  // one sheet at a time: two open modals block each other on Android
  const [sheet, setSheet] = useState<'menu' | 'mcp' | 'mode' | 'model' | 'rename' | null>(null);
  const [confirmAuto, setConfirmAuto] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);

  const sessionId = session.id;
  const live = agent?.live;
  const agentName = agent?.name ?? 'Agent';
  const rows = useMemo(() => view.items.filter((i): i is TranscriptItem => i.kind !== 'unknown'), [view.items]);
  const turns = useMemo(() => [...view.turns.values()], [view.turns]);
  // approval buttons come only from these snapshot records, never from transcript text (T3)
  const permissions = useMemo(
    () => pendingPermissions(snapshot, now).filter((p) => p.sessionId === sessionId),
    [snapshot, now, sessionId],
  );
  // the existing command path: ack errors toast, a lost ack becomes a visible unknown outcome
  const onDecide = useCallback(
    ({ permissionId, decision, revision, ...extra }: ApprovalDecision) =>
      send(commands.approve(permissionId, decision, revision, extra)),
    [send],
  );

  const hasUnknown = Object.values(commandStates).some(
    (c) =>
      c.state === 'unknown' &&
      (c.sessionId === sessionId ||
        (c.permissionId !== undefined && permissionById(snapshot, c.permissionId)?.sessionId === sessionId)),
  );
  const status = view.state.status;
  // ADR-018: a terminal or VS Code is working in this session: the view mirrors
  // it (never Stop, mode or End). ADR-025: a prompt waits for the PC's turn and
  // goes into this same session; an agent without 'pcQueue' can only fork it.
  const livePc = session.livePc === true;
  const busy =
    !livePc && (turns.some((t) => t.status === 'running') || status === 'running' || status === 'waiting');
  const ended = status === 'ended';
  const canEnd = live?.end === true && !ended && !livePc;
  // ADR-017: the composer extras this runtime takes (Claude); the rest stay hidden
  const composer = new Set(live?.composer ?? []);
  const forks = livePc && !composer.has('pcQueue');
  const showModel = composer.has('model') && !ended && !livePc;
  const showRename = composer.has('rename') && !ended && !livePc;
  const showMode = Boolean(live?.permissionModes) && !livePc;
  const onSubmit = (text: string, images?: Parameters<typeof commands.submitPrompt>[2]) => {
    if (!forks) return void send(commands.submitPrompt(sessionId, text, images));
    void send(commands.submitPrompt(sessionId, text, images, true)).then((ack) => {
      if (ack?.ok && ack.sessionId && ack.sessionId !== sessionId) {
        router.replace({ pathname: '/session/[id]', params: { id: ack.sessionId } });
      }
    });
  };
  // ADR-016: the session's folder (Session.project is the workspace path)
  const ws = workspaceOn ? workspaceForProject(snapshot.agents, session.project) : undefined;
  const auto = session.autoApprove === true;
  const canAuto = autoOn && !ended;
  const setAuto = (on: boolean) => {
    setSheet(null);
    if (on) setConfirmAuto(true);
    else void send(commands.setAutoApprove(sessionId, false), 'This session asks again');
  };
  const askAuto = useCallback(() => setConfirmAuto(true), []);
  const kindLabel = agentKindLabel(agent?.kind ?? '');
  const mcp = mcpSummary(view.mcp);
  const pct = composer.has('context') ? contextPercent(view.state.context) : undefined;
  const open = (pathname: '/files/[workspace]' | '/changes/[workspace]', workspace: string) => () => {
    setSheet(null);
    router.push({ pathname, params: { workspace } });
  };
  const items: SessionMenuItem[] = [];
  if (ws) {
    items.push({ label: 'Files', icon: 'folder', onPress: open('/files/[workspace]', ws.id) });
    items.push({ label: 'Changes', icon: 'diff', onPress: open('/changes/[workspace]', ws.id) });
  }
  if (showMode) {
    items.push({
      label: 'Permission mode',
      icon: 'shield-check',
      value: modeLabel(view.state.permissionMode, agent?.kind),
      onPress: () => setSheet('mode'),
    });
  }
  if (showModel) {
    items.push({
      label: 'Model',
      icon: 'chip',
      value: modelLabel(view.state.model, modelChoices(view.state)),
      onPress: () => setSheet('model'),
    });
  }
  if (view.mcp.length) {
    items.push({ label: 'MCP servers', icon: 'plug', value: `${mcp.connected}/${mcp.total}${mcp.attention ? ' · needs sign-in' : ''}`, onPress: () => setSheet('mcp') });
  }
  if (pct !== undefined) items.push({ label: 'Context used', icon: 'pie', value: `${pct}%` });
  if (showRename) items.push({ label: 'Rename', icon: 'pencil', onPress: () => setSheet('rename') });
  if (canEnd) {
    items.push({
      label: 'End session',
      icon: 'stop',
      danger: true,
      onPress: () => {
        setSheet(null);
        setConfirmEnd(true);
      },
    });
  }

  const header = (
    <SessionHeader
      title={session.title}
      // ADR-018: a terminal or VS Code works in it right now
      subtitle={[agentLine(snapshot, agent, host), livePc ? 'open on your computer' : '', auto ? 'approving everything' : '']
        .filter(Boolean)
        .join(' · ')}
      subtitleIcon={<AgentMark kind={agent?.kind} size={14} />}
      status={<StatusPill status={session.status} inverse />}
      onMenu={items.length || canAuto ? () => setSheet('menu') : undefined}
    />
  );

  return (
    <Screen
      safeTop={false}
      scroll={false}
      header={header}
      footer={
        <PromptComposer
          busy={busy}
          promptWhileBusy={live?.promptWhileBusy}
          disabled={hasUnknown || ended}
          placeholder={forks ? 'Continue in a copy on the phone…' : `Message ${agentName}…`}
          hint={
            hasUnknown
              ? 'Not sure it worked. Your computer may have run it'
              : ended
                ? 'This session has ended'
                : forks
                  ? 'Open on your computer: this starts a copy here'
                  : livePc
                    ? 'Your message goes in after this turn'
                    : status === 'starting'
                      ? `Starting ${agentName}…`
                      : undefined
          }
          onSubmit={onSubmit}
          onInterrupt={live?.interrupt && !livePc ? () => void send(commands.interrupt(sessionId)) : undefined}
          slashCommands={composer.has('commands') ? view.state.slashCommands : undefined}
          canAttach={composer.has('images')}
        />
      }
    >
      <LightStatusBar />

      {/* ADR-009: a session on a demo agent/host never reads as live */}
      {agent?.simulated || host?.simulated || hasUnknown || (!connected && view.epoch) || session.forkedFrom ? (
        <View style={styles.notes}>
          {agent?.simulated || host?.simulated ? <SimulatedTag /> : null}
          {session.forkedFrom ? (
            <Text variant="xs" color={colors.text2}>
              A copy of “{session.forkedFrom}”. The one on your computer is unchanged.
            </Text>
          ) : null}
          {!connected && view.epoch ? (
            <Text variant="xs" color={colors.warning}>
              Not connected: this is what arrived so far. The rest comes when you are connected again.
            </Text>
          ) : null}
          {hasUnknown ? <UnknownOutcomeCard /> : null}
        </View>
      ) : null}

      {view.epoch ? (
        <ApproveAllContext.Provider value={canAuto && !auto ? askAuto : undefined}>
          <TranscriptList
            items={rows}
            turns={turns}
            permissions={permissions}
            onDecide={onDecide}
            onOpenLink={openExternal}
            promptWhileBusy={livePc ? 'queue' : live?.promptWhileBusy}
            agentKind={agent?.kind}
            agentName={agentName}
            truncatedBefore={view.truncatedBefore}
            focusItemId={focusItemId}
          />
        </ApproveAllContext.Provider>
      ) : (
        <View style={styles.loading}>
          {error ? (
            <Text variant="sm" color={colors.error} center accessibilityRole="alert">
              The live conversation is unavailable: {error}
            </Text>
          ) : (
            <>
              <ActivityIndicator color={colors.black} />
              <Text variant="sm" color={colors.text2} center>
                {connected ? 'Loading the conversation…' : 'Waiting for the connection to your computer…'}
              </Text>
            </>
          )}
        </View>
      )}

      <McpSheet
        visible={sheet === 'mcp'}
        servers={view.mcp}
        onClose={() => setSheet(null)}
        onAuth={(server, flow) => void send(commands.mcpAuth(sessionId, server, flow))}
        onAuthCallback={(server, url) => void send(commands.mcpAuthCallback(sessionId, server, url))}
        onReconnect={(server) => void send(commands.mcpReconnect(sessionId, server))}
        onOpenUrl={openExternal}
      />
      <SessionMenu
        visible={sheet === 'menu'}
        onClose={() => setSheet(null)}
        autoApprove={canAuto ? { on: auto, onChange: setAuto } : undefined}
        items={items}
      />
      <ModeSheet
        visible={sheet === 'mode'}
        onClose={() => setSheet(null)}
        mode={view.state.permissionMode}
        modes={live?.permissionModes ?? []}
        agentKind={agent?.kind}
        onChange={(mode) => void send(commands.setPermissionMode(sessionId, mode))}
      />
      <ModelSheet
        visible={sheet === 'model'}
        onClose={() => setSheet(null)}
        state={view.state}
        agentName={kindLabel}
        onChange={(model) => void send(commands.setModel(sessionId, model))}
      />
      {sheet === 'rename' ? (
        <RenameSheet
          visible
          onClose={() => setSheet(null)}
          title={session.title}
          agentName={kindLabel}
          onRename={(title) => void send(commands.renameSession(sessionId, title))}
        />
      ) : null}
      <ConfirmModal
        visible={confirmAuto}
        title="Approve everything here?"
        message={`${agentName} can then run commands and change or delete files on your computer without asking you.`}
        note="Only this session. Questions and plans still come to you, and you can switch it off in the menu at any time."
        confirmLabel="Approve everything"
        onConfirm={() => {
          setConfirmAuto(false);
          void send(commands.setAutoApprove(sessionId, true), 'This session stops asking');
        }}
        onCancel={() => setConfirmAuto(false)}
      />
      <ConfirmModal
        visible={confirmEnd}
        title="End this session?"
        message={`${agentName} stops on your computer and this conversation takes no more prompts.`}
        note="The conversation stays on your computer."
        confirmLabel="End session"
        onConfirm={() => {
          setConfirmEnd(false);
          void send(commands.endSession(sessionId));
        }}
        onCancel={() => setConfirmEnd(false)}
      />
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  notes: { gap: spacing.sm, paddingTop: spacing.md },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  progressMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  permBanner: { borderColor: colors.black, gap: spacing.sm },
  permBannerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
}));
