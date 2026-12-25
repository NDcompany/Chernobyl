/**
 * Sub-agents and tasks of one session (ADR-028): who works for it, what runs or is
 * planned beside the conversation, and the hooks and commands it uses.
 */
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import type { SessionWork, WorkAgent, WorkTask } from '@chernobyl/protocol';
import { colors, radii, spacing, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore } from '@/store/appStore';
import { useTheComputer } from '@/data/computer';
import { sessionById } from '@/data/selectors';
import { useSnapshot } from '@/data/state';
import { useSessionWork } from '@/data/work';
import { useNow } from '@/hooks/useReducedMotion';
import { relativeTime } from '@/utils/format';
import { agentTree, cronWords, hookFrom, hookWhen, took, workBadge, workingLine, type TreeRow } from '@/utils/work';
import { Badge, Button, SearchField, SectionTitle, Text } from '@/ui/primitives';
import { Card, EmptyState, PageHeader, Screen } from '@/ui/surface';
import { SegmentedTabs } from '@/ui/lists';
import { Icon } from '@/ui/icons';

type Tab = 'agents' | 'tasks' | 'setup';
const PAGE = 40;

/** "Working for 4 min", or how long it took and when it ended. */
function when(x: WorkAgent | WorkTask, now: number): string {
  if (x.status === 'running') return `for ${took(now - x.startedAt)}`;
  const end = x.endedAt ?? x.startedAt;
  return `${took(end - x.startedAt)}, ${relativeTime(end, now)}`;
}

export default function WorkScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  const connected = useAppStore((s) => s.connection === 'connected');
  const { session: id } = useLocalSearchParams<{ session: string }>();
  const session = sessionById(useSnapshot(), String(id));
  const pc = useTheComputer(session?.hostId);
  const { offered, data, error, refresh } = useSessionWork(String(id), 5000);
  const [tab, setTab] = useState<Tab>('agents');
  if (!authed) return <Redirect href="/sign-in" />;

  return (
    <Screen header={<PageHeader title="Sub-agents and tasks" subtitle={session?.title} />}>
      {!offered && connected ? (
        <EmptyState
          icon="layers"
          title={`Update CHERNOBYL on ${pc}`}
          caption="The version there cannot tell this phone about sub-agents and tasks yet."
        />
      ) : data ? (
        <>
          <SegmentedTabs
            tabs={[
              { key: 'agents', label: 'Sub-agents', badge: data.agentsTotal },
              { key: 'tasks', label: 'Tasks', badge: data.tasks.length + data.schedules.length },
              { key: 'setup', label: 'Set-up' },
            ]}
            active={tab}
            onChange={(k) => setTab(k as Tab)}
          />
          {error ? (
            <Text variant="sm" color={colors.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          {tab === 'agents' ? (
            <Agents work={data} sessionId={String(id)} />
          ) : tab === 'tasks' ? (
            <Tasks work={data} />
          ) : (
            <SetUp work={data} sessionId={String(id)} />
          )}
        </>
      ) : error ? (
        <EmptyState
          icon="layers"
          title="No answer"
          caption={error}
          actionLabel="Try again"
          onAction={refresh}
        />
      ) : (
        <View style={styles.waiting}>
          <ActivityIndicator color={colors.black} />
          <Text variant="sm" color={colors.text2} center>
            {connected ? 'Reading what the session has started.' : `Waiting for ${pc}.`}
          </Text>
        </View>
      )}
    </Screen>
  );
}

function Agents({ work, sessionId }: { work: SessionWork; sessionId: string }) {
  const now = useNow(1000);
  const router = useRouter();
  const [shown, setShown] = useState(PAGE);
  const rows = agentTree(work.agents);
  if (!rows.length) {
    return (
      <EmptyState
        icon="layers"
        title="No sub-agents"
        caption="When this session gives part of its work to another agent, that agent shows here with its own conversation."
      />
    );
  }
  const older = work.agentsTotal - work.agents.length;
  return (
    <>
      <Text variant="sm" color={colors.text2}>
        {workingLine({ agents: work.agents, tasks: [] }) ?? 'No sub-agent is working right now'}. Tap one to read its
        conversation.
      </Text>
      <Card style={styles.list}>
        {rows.slice(0, shown).map((r, i) => (
          <AgentRow
            key={r.agent.id}
            row={r}
            first={i === 0}
            now={now}
            onPress={() =>
              router.push({
                pathname: '/work/agent/[agent]',
                params: { agent: r.agent.id, session: sessionId, title: r.agent.title || r.agent.kind },
              })
            }
          />
        ))}
      </Card>
      {rows.length > shown ? (
        <Button label={`Show ${Math.min(PAGE, rows.length - shown)} more`} variant="secondary" onPress={() => setShown(shown + PAGE)} />
      ) : older > 0 ? (
        <Text variant="xs" color={colors.text2} center>
          {older} older ones are only on the computer.
        </Text>
      ) : null}
    </>
  );
}

function AgentRow({ row, first, now, onPress }: { row: TreeRow; first: boolean; now: number; onPress: () => void }) {
  const { agent, depth } = row;
  const badge = workBadge(agent.status);
  const meta = [agent.kind, agent.group, when(agent, now)].filter(Boolean).join(' · ');
  return (
    <Pressable
      onPress={onPress}
      accessible
      focusable
      accessibilityRole="button"
      accessibilityLabel={`${agent.title || agent.kind}, ${badge.label}, ${meta}${depth ? ', started by the sub-agent above' : ''}`}
      style={({ pressed }) => [styles.row, !first && styles.ruled, pressed && styles.pressed]}
    >
      {/* the line that joins it to the one that started it */}
      {depth ? <View style={[styles.branch, { marginLeft: (Math.min(depth, 3) - 1) * spacing.lg }]} /> : null}
      <View style={styles.words}>
        <Text variant="smStrong" numberOfLines={2}>
          {agent.title || agent.kind}
        </Text>
        <Text variant="xs" color={colors.text2} numberOfLines={2}>
          {meta}
        </Text>
      </View>
      {agent.status === 'done' ? null : <Badge {...badge} />}
      <Icon name="chevron-right" size={15} color={colors.text3} />
    </Pressable>
  );
}

function Tasks({ work }: { work: SessionWork }) {
  const now = useNow(1000);
  const { tasks, schedules } = work;
  if (!tasks.length && !schedules.length) {
    return (
      <EmptyState
        icon="clock"
        title="Nothing in the background"
        caption="Commands that keep running beside the conversation and messages planned for later show here."
      />
    );
  }
  return (
    <>
      {schedules.length ? (
        <View style={styles.section}>
          <SectionTitle>Planned</SectionTitle>
          <Card style={styles.list}>
            {schedules.map((s, i) => (
              <View key={s.id} style={[styles.row, i > 0 && styles.ruled]}>
                <Icon name={s.recurring ? 'refresh' : 'clock'} size={18} color={colors.text2} />
                <View style={styles.words}>
                  <Text variant="smStrong">
                    {s.cron ? cronWords(s.cron) : 'Goes on by itself'}
                    {s.nextAt ? `, in ${took(s.nextAt - now)}` : ''}
                  </Text>
                  <Text variant="xs" color={colors.text2} numberOfLines={3}>
                    {s.title}
                  </Text>
                </View>
              </View>
            ))}
          </Card>
        </View>
      ) : null}
      {tasks.length ? (
        <View style={styles.section}>
          <SectionTitle>In the background</SectionTitle>
          <Card style={styles.list}>
            {tasks.map((t, i) => (
              <View key={t.id} style={[styles.row, i > 0 && styles.ruled]}>
                <Icon name={t.kind === 'monitor' ? 'eye' : 'terminal'} size={18} color={colors.text2} />
                <View style={styles.words}>
                  <Text variant="smStrong" numberOfLines={3}>
                    {t.title || (t.kind === 'monitor' ? 'Watches something' : 'A command')}
                  </Text>
                  <Text variant="xs" color={colors.text2}>
                    {when(t, now)}
                  </Text>
                </View>
                {t.status === 'done' ? null : <Badge {...workBadge(t.status)} />}
              </View>
            ))}
          </Card>
        </View>
      ) : null}
    </>
  );
}

function SetUp({ work, sessionId }: { work: SessionWork; sessionId: string }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  // few at first, so the hooks under them are found
  const [shown, setShown] = useState(8);
  const q = query.trim().toLowerCase();
  const found = work.commands.filter(
    (c) => !q || c.name.toLowerCase().includes(q) || c.description?.toLowerCase().includes(q),
  );
  return (
    <>
      <View style={styles.section}>
        <SectionTitle>Commands</SectionTitle>
        {work.commands.length ? (
          <>
            <Text variant="sm" color={colors.text2}>
              Tap one to put it in your message.
            </Text>
            <SearchField value={query} onChangeText={setQuery} placeholder="Search commands" />
            {found.length ? (
              <Card style={styles.list}>
                {found.slice(0, shown).map((c, i) => (
                  <Pressable
                    key={c.name}
                    accessible
                    focusable
                    accessibilityRole="button"
                    accessibilityLabel={`Use ${c.name}. ${c.description ?? ''}`}
                    onPress={() =>
                      router.dismissTo({ pathname: '/session/[id]', params: { id: sessionId, draft: `/${c.name} ` } })
                    }
                    style={({ pressed }) => [styles.row, i > 0 && styles.ruled, pressed && styles.pressed]}
                  >
                    <View style={styles.words}>
                      <Text variant="mono">/{c.name}</Text>
                      {c.description ? (
                        <Text variant="xs" color={colors.text2} numberOfLines={2}>
                          {c.description}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>
                ))}
              </Card>
            ) : (
              <Text variant="sm" color={colors.text2}>
                No command matches “{query.trim()}”.
              </Text>
            )}
            {found.length > shown ? (
              <Button label={`Show ${Math.min(PAGE, found.length - shown)} more`} variant="secondary" onPress={() => setShown(shown + PAGE)} />
            ) : null}
          </>
        ) : (
          <Text variant="sm" color={colors.text2}>
            Neither you nor this project has added any.
          </Text>
        )}
      </View>
      <View style={styles.section}>
        <SectionTitle>Hooks</SectionTitle>
        <Text variant="sm" color={colors.text2}>
          {work.hooks.length
            ? 'Small programs that run by themselves at these moments.'
            : 'No program runs by itself in this session.'}
        </Text>
        {work.hooks.length ? (
          <Card style={styles.list}>
            {work.hooks.map((h, i) => (
              <View key={i} style={[styles.row, i > 0 && styles.ruled]}>
                <View style={styles.words}>
                  <Text variant="smStrong">{hookWhen(h.event)}</Text>
                  <Text variant="xs" color={colors.text2}>
                    {[h.runs, h.matcher ? `for ${h.matcher.split('|').join(', ')}` : '', hookFrom(h.from)]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
              </View>
            ))}
          </Card>
        ) : null}
      </View>
    </>
  );
}

const styles = themed(() => StyleSheet.create({
  waiting: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.huge },
  section: { gap: spacing.md },
  list: { paddingVertical: spacing.xs, gap: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56, paddingVertical: spacing.sm },
  ruled: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  branch: {
    alignSelf: 'stretch',
    width: spacing.md,
    marginBottom: spacing.lg,
    borderLeftWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border,
    borderBottomLeftRadius: radii.sm,
  },
  words: { flex: 1, gap: spacing.xs },
  pressed: { opacity: 0.6 },
}));
