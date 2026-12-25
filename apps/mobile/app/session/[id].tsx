/**
 * Session workspace. A transcript session on a host that speaks ADR-015
 * (`hello_ack.features` has transcript.v1) opens as the live conversation:
 * streaming transcript, approvals inside the tool cards, follow-ups while the
 * agent works, Stop, and one menu for the rest. Every other session keeps
 * the classic view: output and file changes, with the prompt
 * composer and interrupt control pinned to the bottom.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import type { ScrollViewInstance } from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import type { Agent, Host, Session, TranscriptItem } from '@chernobyl/protocol';
import { colors, spacing, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore } from '@/store/appStore';
import { useSnapshot } from '@/data/state';
import { useCommands, commands } from '@/data/commands';
import { useTheComputer } from '@/data/computer';
import { useLiveEnabled, useLiveSession } from '@/data/live';
import { useSessionWork } from '@/data/work';
import { openExternal } from '@/platform/openExternal';
import { useAutoApproveEnabled, useWorkspaceEnabled } from '@/data/workspace';
import { contextPercent, modelChoices, modelLabel } from '@/utils/composer';
import { mcpSummary, modeLabel } from '@/utils/transcript';
import { workingLine } from '@/utils/work';
import { workspaceForProject } from '@/utils/workspace';
import {
  agentById,
  hostById,
  pendingPermissions,
  permissionById,
  sessionById,
} from '@/data/selectors';
import { answerWord } from '@/utils/alerts';
import { agentKindLabel, folderName, relativeTime } from '@/utils/format';
import { useReducedMotion, useNow } from '@/hooks/useReducedMotion';
import { DemoTag, SessionBadge, Text } from '@/ui/primitives';
import { Screen, PageHeader, SessionHeader, Card, ConfirmModal, EmptyState, LightStatusBar } from '@/ui/surface';
import {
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

type TabKey = 'output' | 'files';

export default function SessionScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  // `focus`: a tool item to scroll to (Approvals tab and notification deep links);
  // `draft`: what another page put in the message box (never sent by itself)
  const { id, focus, draft } = useLocalSearchParams<{ id: string; focus?: string; draft?: string }>();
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
  const pc = useTheComputer(session?.hostId);

  const connected = useAppStore((s) => s.connection === 'connected');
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
          title={connected ? 'Session not found' : `Connecting to ${pc}…`}
          caption={connected ? 'It may have been removed or the link is outdated.' : 'The session opens as soon as it answers.'}
          actionLabel="Back"
          onAction={() => (router.canGoBack() ? router.back() : router.replace('/sessions'))}
        />
      </Screen>
    );
  }

  if (session.transcript && liveOn) {
    return <ConversationScreen session={session} agent={agent} host={host} focusItemId={focus} draft={draft} />;
  }

  const busy = session.status === 'running' || session.status === 'waiting';

  const header = (
    <SessionHeader
      title={session.title}
      subtitle={`${agentName} · ${pc}`}
      subtitleIcon={<AgentMark kind={agent?.kind} size={14} />}
      status={<SessionBadge session={session} inverse />}
    />
  );

  const tabs = [
    { key: 'output', label: 'Output' },
    { key: 'files', label: 'Files', badge: session.files.length || undefined },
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
          hint={hasUnknown ? 'Not sure your last message arrived' : undefined}
          onSubmit={(text) => void send(commands.submitPrompt(session.id, text))}
          onInterrupt={() => void send(commands.interrupt(session.id), 'Stopped')}
        />
      }
      contentStyle={{ gap: spacing.xl }}
    >
      <LightStatusBar />

      {/* ADR-009: a session on a demo agent/host never reads as live */}
      {agent?.simulated || host?.simulated ? <DemoTag /> : null}

      {pendingPermission ? (
        <Card
          strong
          onPress={() => router.push(`/permission/${pendingPermission.id}`)}
          accessibilityLabel={`${pendingPermission.title}: ${pendingPermission.command}. Open the request.`}
          style={styles.permBanner}
        >
          <View style={styles.permBannerRow}>
            <Icon name="shield-check" size={20} color={colors.black} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="smStrong">{pendingPermission.title}</Text>
              <Text variant="mono" color={colors.text2} numberOfLines={2}>
                {pendingPermission.command}
              </Text>
            </View>
            <Icon name="chevron-right" size={18} color={colors.text3} />
          </View>
        </Card>
      ) : null}

      {hasUnknown ? <UnknownOutcomeCard pc={pc} /> : null}

      <Card style={{ gap: spacing.sm }}>
        <View style={styles.progressMeta}>
          <Icon name="folder" size={14} color={colors.text3} />
          <Text variant="sm" color={colors.text2} numberOfLines={1} style={{ flex: 1 }}>
            {folderName(session.project)}
          </Text>
          <Text variant="xs" color={colors.text2}>
            {relativeTime(session.lastActivityAt, now)}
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
                Last message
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
            caption="Files the agent makes, changes or deletes show up here."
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

    </Screen>
  );
}

/** Mandate section 9: a command whose ack never came stays visibly unresolved. */
function UnknownOutcomeCard({ pc }: { pc: string }) {
  return (
    <Card style={{ borderColor: colors.warning, gap: spacing.xs }}>
      <Text variant="bodyStrong" color={colors.warning}>
        Not sure it worked
      </Text>
      <Text variant="xs" color={colors.text2}>
        The connection dropped before {pc} answered. Look at the conversation before you send it again.
      </Text>
    </Card>
  );
}

interface ConversationProps {
  session: Session;
  agent?: Agent;
  host?: Host;
  /** deep link: the tool card to scroll to */
  focusItemId?: string;
  draft?: string;
}

/** ADR-015 §5: the live conversation, fed by useLiveSession (same transport stream as the snapshot). */
function ConversationScreen({ session, agent, host, focusItemId, draft }: ConversationProps) {
  useScheme();
  const send = useCommands();
  const snapshot = useSnapshot();
  const now = useNow(30_000);
  const connected = useAppStore((s) => s.connection === 'connected');
  const commandStates = useAppStore((s) => s.commandStates);
  const { view, error } = useLiveSession(session.id);
  const pc = useTheComputer(session.hostId);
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
      send(
        commands.approve(permissionId, decision, revision, extra),
        answerWord(decision, permissionById(snapshot, permissionId)?.detail?.kind),
      ),
    [send, snapshot],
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
  // ADR-028: sub-agents, background tasks, plans, hooks and commands
  const work = useSessionWork(sessionId, 20_000, composer.has('work'));
  const working = workingLine(work.data);
  const slashCommands = useMemo(
    () => [...new Set([...(view.state.slashCommands ?? []), ...(work.data?.commands ?? []).map((c) => c.name)])],
    [view.state.slashCommands, work.data?.commands],
  );
  const openWork = () => {
    setSheet(null);
    router.push({ pathname: '/work/[session]', params: { session: sessionId } });
  };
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
    else void send(commands.setAutoApprove(sessionId, false), 'It asks you again in this session');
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
  if (work.offered && composer.has('work')) {
    items.push({ label: 'Sub-agents and tasks', icon: 'layers', onPress: openWork });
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
      value: modelLabel(view.state.model, modelChoices(view.state, agent?.kind)),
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
      subtitle={`${agentName} · ${pc}`}
      note={auto ? 'Allows everything' : undefined}
      subtitleIcon={<AgentMark kind={agent?.kind} size={14} />}
      status={<SessionBadge session={session} inverse />}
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
          placeholder={forks ? 'Continue in a copy…' : `Message ${agentName}…`}
          hint={
            hasUnknown
              ? 'Not sure your last message arrived'
              : ended
                ? 'This session has ended'
                : forks
                  ? `In use on ${pc}: this starts a copy`
                  : status === 'starting'
                    ? `Starting ${agentName}…`
                    : undefined
          }
          onSubmit={onSubmit}
          onInterrupt={live?.interrupt && !livePc ? () => void send(commands.interrupt(sessionId)) : undefined}
          slashCommands={composer.has('commands') ? slashCommands : undefined}
          slashHelp={work.data?.commands}
          draft={draft}
          canAttach={composer.has('images')}
        />
      }
    >
      <LightStatusBar />

      {/* ADR-009: a session on a demo agent/host never reads as live */}
      {agent?.simulated || host?.simulated || hasUnknown || session.forkedFrom ? (
        <View style={styles.notes}>
          {agent?.simulated || host?.simulated ? <DemoTag /> : null}
          {session.forkedFrom ? (
            <Text variant="xs" color={colors.text2}>
              A copy of “{session.forkedFrom}”. The one on {pc} is unchanged.
            </Text>
          ) : null}
          {hasUnknown ? <UnknownOutcomeCard pc={pc} /> : null}
        </View>
      ) : null}

      {working ? (
        <Pressable
          onPress={openWork}
          accessible
          focusable
          accessibilityRole="button"
          accessibilityLabel={`${working}. Show them`}
          style={({ pressed }) => [styles.working, pressed && styles.pressed]}
        >
          <Icon name="layers" size={16} color={colors.text2} />
          <Text variant="sm" color={colors.text2} style={styles.workingText}>
            {working}
          </Text>
          <Icon name="chevron-right" size={15} color={colors.text3} />
        </Pressable>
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
              This conversation did not open: {error}
            </Text>
          ) : (
            <>
              <ActivityIndicator color={colors.black} />
              <Text variant="sm" color={colors.text2} center>
                {connected ? 'Loading the conversation…' : `Waiting for ${pc}…`}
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
        agentKind={agent?.kind}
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
        title="Allow everything here?"
        message={`${agentName} can then run commands and change or delete files on ${pc} without asking you.`}
        note="Only this session. Questions and plans still come to you, and you can switch it off in the menu at any time."
        confirmLabel="Allow everything"
        onConfirm={() => {
          setConfirmAuto(false);
          void send(commands.setAutoApprove(sessionId, true), 'It stops asking in this session');
        }}
        onCancel={() => setConfirmAuto(false)}
      />
      <ConfirmModal
        visible={confirmEnd}
        title="End this session?"
        message={`${agentName} stops on ${pc} and this conversation takes no more messages.`}
        note={`You can still read it, here and on ${pc}.`}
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
  working: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  workingText: { flex: 1 },
  pressed: { opacity: 0.6 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  progressMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  permBanner: { borderColor: colors.black, gap: spacing.sm },
  permBannerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
}));
