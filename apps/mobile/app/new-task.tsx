/**
 * New task (modal) — pick an agent, describe the job, start a session.
 * Pre-filled when opened from an agent detail screen (?agent=<id>).
 */
import { useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { colors, spacing } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore } from '@/store/appStore';
import { useSnapshot } from '@/data/state';
import { computers, hostById } from '@/data/selectors';
import { did } from '@/data/achievements';
import { useTheComputer } from '@/data/computer';
import { useCommands, commands } from '@/data/commands';
import { agentKindLabel } from '@/utils/format';
import { newTaskModels, titleFrom } from '@/utils/composer';
import { zodHandler } from '@/forms/zodBridge';
import { Button, Chip, DemoTag, Text, TextField } from '@/ui/primitives';
import { MicButton } from '@/ui/voice';
import { Screen, PageHeader, Card, EmptyState } from '@/ui/surface';
import { useWhichComputer } from '@/ui/computers';
import { AgentMark } from '@/ui/agentMark';

const taskSchema = z.object({
  agentId: z.string().min(1, 'Choose an agent'),
  title: z
    .string()
    .trim()
    .max(80, 'Keep the name under 80 characters'),
  prompt: z
    .string()
    .trim()
    .min(1, 'Type a message first')
    .max(32000, 'The message is too long'),
  project: z.string().trim().max(80, 'Project name is too long'),
});

type TaskForm = z.infer<typeof taskSchema>;

export default function NewTaskScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  const integrations = useAppStore((s) => s.settings.integrations);
  const snapshot = useSnapshot();
  const send = useCommands();
  const router = useRouter();
  const params = useLocalSearchParams<{ agent?: string }>();
  const [busy, setBusy] = useState(false);
  const [submittedCommandId, setSubmittedCommandId] = useState<string | null>(null);
  // ADR-017/022: the session starts on this model; 'default' sends none
  const [model, setModel] = useState('default');
  const commandStates = useAppStore((s) => s.commandStates);

  const unknownCommand = submittedCommandId ? commandStates[submittedCommandId] : null;
  const isUnknown = unknownCommand?.state === 'unknown';

  const available = snapshot.agents.filter(
    (a) => a.acceptsNewSession && integrations[a.kind] !== false,
  );
  const preselect = available.find((a) => a.id === params.agent) ?? available[0];

  const form = useForm<TaskForm>({
    defaultValues: {
      agentId: preselect?.id ?? '',
      title: '',
      prompt: '',
      project: preselect?.live?.workspaces?.[0]?.id ?? '',
    },
  });
  const selectedAgentId = form.watch('agentId');
  const project = form.watch('project');
  const selectedAgent = available.find((a) => a.id === selectedAgentId);
  const pc = useTheComputer(selectedAgent?.hostId);
  const many = computers(snapshot).length > 1;
  const which = useWhichComputer();
  const spoken = useRef(false);
  // ADR-015: a spawning runtime starts only in a workspace allow-listed on the PC;
  // create_session.project then carries the workspace id
  const workspaces = selectedAgent?.live?.workspaces ?? [];
  // ADR-021/022: OpenCode and Antigravity send their own lists, Claude Code takes its aliases;
  // Codex picks its model inside the session
  const pickModel = selectedAgent?.kind !== 'codex' && (selectedAgent?.live?.composer?.includes('model') ?? false);
  const modelList = newTaskModels(selectedAgent?.live?.models, selectedAgent?.kind);

  // Auto-navigate when reconciled on reconnect
  useEffect(() => {
    if (submittedCommandId) {
      const entry = commandStates[submittedCommandId];
      if (entry && (entry.state === 'accepted' || entry.state === 'completed') && entry.sessionId) {
        router.replace(`/session/${entry.sessionId}`);
      }
    }
  }, [submittedCommandId, commandStates, router]);

  if (!authed) return <Redirect href="/sign-in" />;

  const submit = zodHandler(taskSchema, form, (data) => {
    setBusy(true);
    void (async () => {
      const offered = modelList.some((m) => m.value === model);
      const chosen = pickModel && offered && model !== 'default' ? model : undefined;
      const msg = commands.createSession(data.agentId, data.title || titleFrom(data.prompt), data.prompt, data.project || undefined, chosen);
      setSubmittedCommandId('commandId' in msg ? msg.commandId : null);
      const ack = await send(msg);
      setBusy(false);
      if (ack?.ok && spoken.current) did({ type: 'voice' });
      if (ack?.ok && ack.sessionId) {
        router.replace(`/session/${ack.sessionId}`);
      }
    })();
  });

  return (
    <Screen
      header={<PageHeader title="New task" subtitle={which} />}
      // above the keyboard too, so a short message needs no scroll
      footer={
        available.length ? (
          <Button
            label="Start"
            icon="arrow-right"
            loading={busy}
            disabled={isUnknown}
            onPress={submit}
            accessibilityLabel="Start the task"
          />
        ) : undefined
      }
    >
      {available.length === 0 ? (
        <EmptyState
          icon="bot"
          title="No agent is accepting tasks"
          caption="Connect your computer, or turn an agent on under Agents in your profile."
          actionLabel="Agents"
          onAction={() => router.replace('/settings/agents')}
        />
      ) : (
        <>
          <View style={{ gap: 6 }}>
            <Text variant="smStrong">Agent</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: spacing.sm, paddingRight: spacing.xl }}
            >
              {available.map((a) => (
                <Chip
                  key={a.id}
                  label={many ? `${a.name} · ${hostById(snapshot, a.hostId)?.name ?? ''}` : a.name}
                  icon={<AgentMark kind={a.kind} size={16} />}
                  active={selectedAgentId === a.id}
                  onPress={() => {
                    form.setValue('agentId', a.id, { shouldDirty: true });
                    // a workspace id means nothing to another agent, and vice versa
                    form.setValue('project', a.live?.workspaces?.[0]?.id ?? '');
                    // and a model name means nothing to another runtime
                    setModel('default');
                  }}
                />
              ))}
            </ScrollView>
            {form.formState.errors.agentId ? (
              <Text variant="xs" color={colors.error} accessibilityRole="alert">
                {String(form.formState.errors.agentId.message)}
              </Text>
            ) : null}
            {selectedAgent?.kind === 'hermes' ? (
              <Text variant="xs" color={colors.text2}>
                {`Hermes runs most commands without asking you. To be asked every time, run this once on ${pc}: hermes config set approvals.tools.terminal ask`}
              </Text>
            ) : null}
          </View>

          {selectedAgent?.simulated ? <DemoTag /> : null}

          <TextField form={form} name="prompt" label="What should it do?" placeholder="Type it, or tap the microphone and say it…" multiline
            accessory={
              <MicButton
                text={form.watch('prompt')}
                onText={(t) => {
                  spoken.current = true;
                  form.setValue('prompt', t, { shouldDirty: true });
                }}
              />
            }
          />
          <TextField form={form} name="title" label="Name (optional)" placeholder="The first words of your message" />
          {workspaces.length > 0 ? (
            <View style={{ gap: 6 }}>
              <Text variant="smStrong">Folder</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: spacing.sm, paddingRight: spacing.xl }}
              >
                {workspaces.map((w) => (
                  <Chip
                    key={w.id}
                    label={w.label}
                    active={project === w.id}
                    onPress={() => form.setValue('project', w.id, { shouldDirty: true })}
                  />
                ))}
              </ScrollView>
              <Text variant="mono" color={colors.text2} numberOfLines={1} ellipsizeMode="head">
                {workspaces.find((w) => w.id === project)?.path ?? 'Choose a folder'}
              </Text>
              <Text variant="xs" color={colors.text2}>
                Only the folders you allowed on {pc} are here.
              </Text>
            </View>
          ) : null}
          {pickModel && modelList.length > 1 ? (
            <View style={{ gap: 6 }}>
              <Text variant="smStrong">Model</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: spacing.sm, paddingRight: spacing.xl }}
              >
                {modelList.map((m) => (
                  <Chip key={m.value} label={m.label} active={model === m.value} onPress={() => setModel(m.value)} />
                ))}
              </ScrollView>
              <Text variant="xs" color={colors.text2}>
                {`Default is the one ${agentKindLabel(selectedAgent?.kind ?? '')} uses on ${pc}. You can switch later.`}
              </Text>
            </View>
          ) : null}
          {workspaces.length > 0 ? null : selectedAgent?.simulated ? (
            // a real agent never takes a folder typed on the phone (ADR-015 §4.2.3)
            <TextField
              form={form}
              name="project"
              label="Project (optional)"
              placeholder="workspace/atlas"
              hint="Working directory label for the session"
              autoCapitalize="none"
            />
          ) : null}

          {isUnknown ? (
            <Card style={{ borderColor: colors.warning, gap: spacing.xs }}>
              <Text variant="bodyStrong" color={colors.warning}>
                Not sure it worked
              </Text>
              <Text variant="xs" color={colors.text2}>
                The connection dropped before {pc} answered, so it may have started. Look in Sessions before you start it again.
              </Text>
            </Card>
          ) : null}

        </>
      )}
    </Screen>
  );
}
