/**
 * List/detail components: agent cards, session rows, permission cards,
 * activity rows, the prompt composer, task timeline, output block, file
 * rows and segmented tabs.
 */
import { useForm } from 'react-hook-form';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import {
  PROMPT_IMAGES_DATA_MAX,
  PROMPT_IMAGES_MAX,
  type ActivityEvent,
  type Agent,
  type FileChange,
  type Host,
  type PermissionRequest,
  type PromptImage,
  type Session,
  type SessionStep,
} from '@chernobyl/protocol';
import { colors, spacing, radii, typography, themed } from '@/theme/tokens';
import {
  Badge,
  Button,
  DemoTag,
  RiskBadge,
  SessionBadge,
  Text,
} from '@/ui/primitives';
import { Card } from '@/ui/surface';
import { AgentIcon } from '@/ui/graphics';
import { did } from '@/data/achievements';
import { useTheComputer } from '@/data/computer';
import { useSnapshot } from '@/data/state';
import { agentLine, computers } from '@/data/selectors';
import { AgentMark } from '@/ui/agentMark';
import { Icon, type IconName } from '@/ui/icons';
import { MicButton } from '@/ui/voice';
import { zodHandler } from '@/forms/zodBridge';
import {
  FRAME_MAX_BYTES,
  cleanBase64,
  filterSlashCommands,
  imageBudgetLeft,
  sealedFrameBytes,
  slashQuery,
} from '@/utils/composer';
import { z } from 'zod';
import { agentBadge, countdown, folderName, relativeTime, sessionBadge, wrapPath } from '@/utils/format';
import { outcomeWord } from '@/utils/alerts';
import { useNow } from '@/hooks/useReducedMotion';

/* ------------------------------------------------------------------ */
/* Agent card                                                          */
/* ------------------------------------------------------------------ */

export interface AgentCardProps {
  agent: Agent;
  host?: Host;
  activeCount?: number;
  totalCount?: number;
  onPress?: () => void;
  variant?: 'tile' | 'row';
}

export function AgentCard({ agent, host, activeCount = 0, totalCount, onPress, variant = 'row' }: AgentCardProps) {
  const snapshot = useSnapshot();
  const many = computers(snapshot).length > 1;
  const needsYou = snapshot.sessions.some((s) => s.agentId === agent.id && s.status === 'waiting');
  const badge = agentBadge(agent.state, needsYou);
  // ADR-009: demo entities never read as live
  const simulated = Boolean(agent.simulated || host?.simulated);
  const sessions = totalCount === 1 ? '1\u00a0session' : totalCount ? `${totalCount}\u00a0sessions` : 'No sessions yet';
  // one live session is what the badge says already
  const countLabel = activeCount > 1 ? `${activeCount} live, ${sessions}` : sessions;
  const where = many && host ? host.name : undefined;

  const body =
    variant === 'tile' ? (
      <View style={styles.tile}>
        <View style={styles.tileTop}>
          <AgentIcon kind={agent.kind} size={42} />
          <Badge {...badge} />
        </View>
        <Text variant="bodyStrong" numberOfLines={2}>
          {agent.name}
        </Text>
        <Text variant="xs" color={colors.text2} numberOfLines={2}>
          {where ?? countLabel}
        </Text>
        {simulated ? <DemoTag /> : null}
      </View>
    ) : (
      <View style={styles.rowCard}>
        <AgentIcon kind={agent.kind} size={44} />
        <View style={{ flex: 1, gap: 3 }}>
          <View style={styles.sessionHead}>
            <Text variant="bodyStrong" numberOfLines={2} style={{ flex: 1 }}>
              {agent.name}
            </Text>
            <Badge {...badge} />
          </View>
          <Text variant="xs" color={colors.text2} numberOfLines={2}>
            {where ? `${where} · ` : ''}
            {countLabel}
          </Text>
          {simulated ? <DemoTag /> : null}
        </View>
        <Icon name="chevron-right" size={18} color={colors.text3} />
      </View>
    );

  if (!onPress) return <View style={variant === 'tile' ? styles.tileWrap : undefined}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      focusable
      accessible
      accessibilityRole="button"
      accessibilityLabel={[agent.name, where, badge.label, countLabel, simulated && 'demo'].filter(Boolean).join(', ')}
      style={({ pressed }) => [
        variant === 'tile' ? styles.tileWrap : undefined,
        pressed && { opacity: 0.85, transform: [{ scale: 0.99 }] },
      ]}
    >
      {body}
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Session row                                                         */
/* ------------------------------------------------------------------ */

export interface SessionRowProps {
  session: Session;
  agent?: Agent;
  host?: Host;
  /** on the agent's own page its name is already in the header */
  hideAgent?: boolean;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

export function SessionRow({ session, agent, host, hideAgent = false, onPress, style }: SessionRowProps) {
  const now = useNow(60_000);
  const snapshot = useSnapshot();
  const simulated = Boolean(agent?.simulated || host?.simulated);
  const line = [
    hideAgent ? (computers(snapshot).length > 1 ? host?.name : undefined) : agentLine(snapshot, agent, host),
    session.project ? folderName(session.project) : undefined,
  ]
    .filter(Boolean)
    .join(' · ');
  const when = relativeTime(session.lastActivityAt, now);
  return (
    <Card
      onPress={onPress}
      accessibilityLabel={[session.title, sessionBadge(session)?.label, line, when, simulated && 'demo'].filter(Boolean).join(', ')}
      style={[styles.sessionRow, style]}
    >
      <View style={styles.sessionHead}>
        <Text variant="bodyStrong" numberOfLines={2} style={{ flex: 1 }}>
          {session.title}
        </Text>
        <SessionBadge session={session} />
      </View>
      <View style={styles.sessionMeta}>
        {hideAgent ? <Icon name="folder" size={14} color={colors.text3} /> : <AgentMark kind={agent?.kind} size={16} />}
        <Text variant="xs" color={colors.text2} numberOfLines={2} style={{ flex: 1 }}>
          {line}
        </Text>
        <Text variant="xs" color={colors.text2}>
          {when}
        </Text>
      </View>
      {session.forkedFrom ? (
        <Text variant="xs" color={colors.text2} numberOfLines={1}>
          Copy of “{session.forkedFrom}”
        </Text>
      ) : null}
      {simulated ? <DemoTag /> : null}
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Mono block (commands / paths on black)                              */
/* ------------------------------------------------------------------ */

export function MonoBlock({ text, caption }: { text: string; caption?: string }) {
  return (
    <View style={styles.monoBlock}>
      {caption ? (
        <Text variant="xs" color="rgba(255,255,255,0.6)">
          {caption}
        </Text>
      ) : null}
      <Text variant="mono" color={colors.onPanel} selectable>
        {text}
      </Text>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Permission request card                                             */
/* ------------------------------------------------------------------ */

export interface PermissionCardProps {
  permission: PermissionRequest;
  agent?: Agent;
  host?: Host;
  session?: Session;
  onPress?: () => void;
  now?: number;
  variant?: 'compact' | 'full';
  /** dimmed state for already-decided requests */
  resolved?: boolean;
}

export function PermissionCard({
  permission,
  agent,
  host,
  session,
  onPress,
  now,
  variant = 'compact',
  resolved = false,
}: PermissionCardProps) {
  // callers with a live ticker pass `now`; static callers fall back to mount time
  const [mountedAt] = useState(() => Date.now());
  const line = agentLine(useSnapshot(), agent, host);
  const nowMs = now ?? mountedAt;
  const left = permission.status === 'pending' ? countdown(permission.expiresAt, nowMs) : '';
  const simulated = Boolean(agent?.simulated || host?.simulated);
  // a decided one says what was decided; the risk is no longer the question
  const outcome = resolved ? outcomeWord(permission.decision ?? permission.status) : undefined;
  const label = [
    permission.title,
    permission.command,
    line,
    session?.title,
    outcome ?? `${permission.risk} risk`,
    resolved && permission.decidedBy && `on ${permission.decidedBy}`,
    left,
    simulated && 'demo',
  ]
    .filter(Boolean)
    .join(', ');
  const foot = (
    <View style={styles.permFoot}>
      {outcome ? <Badge label={outcome} /> : <RiskBadge risk={permission.risk} />}
      {simulated ? <DemoTag /> : null}
      {resolved && permission.decidedBy ? (
        <Text variant="xs" color={colors.text2} numberOfLines={1} style={{ flexShrink: 1 }}>
          on {permission.decidedBy}
        </Text>
      ) : null}
      {left ? (
        <Text variant="xs" color={colors.text2}>
          {left}
        </Text>
      ) : null}
    </View>
  );

  if (variant === 'compact') {
    return (
      <Card onPress={onPress} accessibilityLabel={label} style={styles.permCompact}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="smStrong" numberOfLines={2}>
            {permission.title}
          </Text>
          <Text variant="mono" color={colors.text2} numberOfLines={2}>
            {wrapPath(permission.command)}
          </Text>
          <Text variant="xs" color={colors.text2} numberOfLines={2}>
            {line}
            {session ? ` · ${session.title}` : ''}
          </Text>
          {foot}
        </View>
        <Icon name="chevron-right" size={16} color={colors.text3} />
      </Card>
    );
  }

  return (
    <Card onPress={onPress} accessibilityLabel={label} style={styles.permFull}>
      <View style={styles.permHead}>
        <AgentIcon kind={agent?.kind ?? 'custom'} size={40} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong" numberOfLines={2}>
            {permission.title}
          </Text>
          <Text variant="xs" color={colors.text2} numberOfLines={2}>
            {line}
            {session ? ` · ${session.title}` : ''}
          </Text>
        </View>
      </View>
      <MonoBlock text={permission.command} />
      {foot}
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Activity row                                                        */
/* ------------------------------------------------------------------ */

const ACTIVITY_ICON: Record<ActivityEvent['kind'], IconName> = {
  session: 'layers',
  permission: 'shield-check',
  host: 'monitor',
  agent: 'bot',
};

export function ActivityRow({
  event,
  time,
  onPress,
}: {
  event: ActivityEvent;
  time: string;
  onPress?: () => void;
}) {
  const body = (
    <View style={styles.activityRow}>
      <View style={styles.activityIcon}>
        <Icon name={ACTIVITY_ICON[event.kind]} size={15} color={colors.text2} />
      </View>
      <Text variant="sm" color={colors.text} style={{ flex: 1 }}>
        {event.text}
      </Text>
      <Text variant="xs" color={colors.text2}>
        {time}
      </Text>
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable onPress={onPress} focusable accessible accessibilityRole="button" style={({ pressed }) => pressed && { opacity: 0.7 }}>
      {body}
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Prompt composer                                                     */
/* ------------------------------------------------------------------ */

const promptSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(1, 'Type a message first')
    // ADR-015 §3.4: submit_prompt.text limit
    .max(32_000, 'Message is too long (32,000 characters at most)'),
});

/** Said only once there is something to send: where it will go. */
const BUSY_CAPTION = {
  merge: 'It reads this while it works',
  queue: 'Sent when it finishes what it is doing',
  none: 'Wait until it finishes, or stop it first',
} as const;

export interface PromptComposerProps {
  /** `images` is empty unless `canAttach` and the user added photos (ADR-017). */
  onSubmit: (text: string, images: PromptImage[]) => void;
  /** shows Stop while busy */
  onInterrupt?: () => void;
  /** a turn is running (or the session waits) */
  busy?: boolean;
  /**
   * ADR-015 `Agent.live.promptWhileBusy`: 'merge' and 'queue' keep sending
   * enabled while busy and say where the prompt goes; 'none' (default)
   * blocks sending meanwhile.
   */
  promptWhileBusy?: 'merge' | 'queue' | 'none';
  disabled?: boolean;
  hint?: string;
  placeholder?: string;
  /** ADR-017: slash command names; a leading "/" lists the matching ones. */
  slashCommands?: string[];
  /** ADR-028: what they do, for those that say it. */
  slashHelp?: { name: string; description?: string }[];
  /** Text another page put here; the person still sends it. */
  draft?: string;
  /** ADR-017: the camera button (agents whose `live.composer` has 'images'). */
  canAttach?: boolean;
}

/** A photo waiting in the composer; `uri` is the local preview, never sent. */
interface ComposerImage extends PromptImage {
  uri: string;
}

export function PromptComposer({
  onSubmit,
  onInterrupt,
  busy = false,
  promptWhileBusy = 'none',
  disabled = false,
  hint,
  placeholder = 'Message…',
  slashCommands,
  slashHelp,
  draft,
  canAttach = false,
}: PromptComposerProps) {
  const form = useForm<{ prompt: string }>({ defaultValues: { prompt: draft ?? '' } });
  useEffect(() => {
    if (draft) form.setValue('prompt', draft, { shouldDirty: true });
  }, [draft, form]);
  const [images, setImages] = useState<ComposerImage[]>([]);
  const [camera, setCamera] = useState(false);
  const [tooLarge, setTooLarge] = useState(false);
  const spoken = useRef(false);
  const text = form.watch('prompt') ?? '';
  const query = slashCommands?.length ? slashQuery(text) : null;
  const matches = query === null || !slashCommands ? [] : filterSlashCommands(slashCommands, query);
  const help = (name: string) => slashHelp?.find((c) => c.name === name)?.description;
  const submit = zodHandler(promptSchema, form, (data) => {
    const prompt = data.prompt.trim();
    const payload = images.map(({ mediaType, data: b64 }) => ({ mediaType, data: b64 }));
    // one WebSocket frame carries the whole prompt (ADR-017): check before sending
    const probe = { type: 'submit_prompt', commandId: 'x'.repeat(48), sessionId: 'x'.repeat(64), text: prompt, images: payload };
    if (payload.length && sealedFrameBytes(probe) > FRAME_MAX_BYTES) {
      setTooLarge(true);
      return;
    }
    setTooLarge(false);
    onSubmit(prompt, payload);
    if (spoken.current) did({ type: 'voice' });
    spoken.current = false;
    setImages([]);
    form.reset({ prompt: '' });
  });
  const error = form.formState.errors.prompt?.message;
  const note =
    hint ??
    (busy && text.trim()
      ? BUSY_CAPTION[promptWhileBusy]
      : images.length
        ? `${images.length} of ${PROMPT_IMAGES_MAX} photos`
        : undefined);
  const full = images.length >= PROMPT_IMAGES_MAX;
  const canSend = !disabled && !(busy && promptWhileBusy === 'none') && text.trim().length > 0;
  const canStop = busy && onInterrupt !== undefined;

  return (
    <View style={styles.composerWrap}>
      {matches.length ? (
        <ScrollView style={styles.slashMenu} keyboardShouldPersistTaps="handled">
          {matches.map((name) => (
            <Pressable
              key={name}
              onPress={() => form.setValue('prompt', `/${name} `, { shouldDirty: true })}
              accessibilityRole="button"
              accessibilityLabel={`Insert /${name}`}
              style={({ pressed }) => [styles.slashRow, pressed && styles.pressed]}
            >
              <Text variant="mono" numberOfLines={1}>
                /{name}
              </Text>
              {help(name) ? (
                <Text variant="xs" color={colors.text2} numberOfLines={1}>
                  {help(name)}
                </Text>
              ) : null}
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {images.length ? (
        <View style={styles.thumbRow}>
          {images.map((im, i) => (
            <View key={im.uri} style={styles.thumb}>
              <Image source={{ uri: im.uri }} style={styles.thumbImage} accessibilityIgnoresInvertColors />
              <Pressable
                onPress={() => {
                  setTooLarge(false);
                  setImages(images.filter((_, j) => j !== i));
                }}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Remove photo ${i + 1}`}
                style={styles.thumbRemove}
              >
                <Icon name="x" size={12} color={colors.white} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      {tooLarge || error ? (
        <Text variant="xs" color={colors.error} accessibilityRole="alert" style={styles.composerNote}>
          {error ?? 'Too large to send in one message: remove a photo or shorten the text.'}
        </Text>
      ) : note ? (
        <Text variant="xs" color={colors.text2} numberOfLines={2} style={styles.composerNote}>
          {note}
        </Text>
      ) : null}
      <View style={styles.composer}>
        {canAttach ? (
          <Pressable
            onPress={() => setCamera(true)}
            disabled={disabled || full}
            accessibilityRole="button"
            accessibilityLabel="Attach a photo"
            accessibilityState={{ disabled: disabled || full }}
            style={({ pressed }) => [styles.composerIcon, (disabled || full) && styles.dimmed, pressed && styles.pressed]}
          >
            <Icon name="camera" size={20} color={colors.text2} />
          </Pressable>
        ) : null}
        <TextInput
          value={text}
          onChangeText={(t) => {
            form.setValue('prompt', t, { shouldDirty: true });
            if (error) form.clearErrors('prompt');
          }}
          placeholder={placeholder}
          placeholderTextColor={colors.text3}
          multiline
          accessibilityLabel={placeholder}
          style={[styles.composerInput, !canAttach && styles.composerInputFirst]}
        />
        <MicButton
          text={text}
          disabled={disabled}
          onText={(t) => {
            spoken.current = true;
            form.setValue('prompt', t, { shouldDirty: true });
            if (error) form.clearErrors('prompt');
          }}
        />
        {canStop ? (
          <Pressable
            onPress={onInterrupt}
            accessibilityRole="button"
            accessibilityLabel="Stop"
            style={({ pressed }) => [styles.round, canSend ? styles.roundPlain : styles.roundFilled, pressed && styles.pressed]}
          >
            <Icon name="stop" size={20} color={canSend ? colors.black : colors.white} />
          </Pressable>
        ) : null}
        {canSend || !canStop ? (
          <Pressable
            onPress={() => void submit()}
            disabled={!canSend}
            accessibilityRole="button"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: !canSend }}
            style={({ pressed }) => [styles.round, styles.roundFilled, !canSend && styles.dimmed, pressed && styles.pressed]}
          >
            <Icon name="send" size={18} color={colors.white} />
          </Pressable>
        ) : null}
      </View>
      {canAttach ? (
        <PhotoCapture
          visible={camera}
          budget={imageBudgetLeft(images, PROMPT_IMAGES_DATA_MAX)}
          onClose={() => setCamera(false)}
          onCapture={(im) => setImages((list) => [...list, im].slice(0, PROMPT_IMAGES_MAX))}
        />
      ) : null}
    </View>
  );
}

/**
 * The size the camera aims for (CameraX takes the closest supported size at or
 * below it; Claude downsizes past 1568 px anyway). A fixed prop from mount: a
 * `pictureSize` set later (it was picked in onCameraReady) rebinds the camera
 * just after it opened, and on the emulator that second session hung and failed.
 */
const SHOT_SIZE = '1280x960';
/** JPEG qualities tried in turn until the photo fits what is left of the budget. */
const SHOT_QUALITIES = [0.7, 0.5, 0.35, 0.2, 0.1];

/**
 * ADR-017: one photo from the camera (expo-camera, already in the app for the
 * pairing QR). Gallery picking would need expo-image-picker, which the app
 * does not ship. The photo is re-encoded at falling JPEG quality until its
 * base64 fits `budget`; it stays on the phone until the prompt is sent.
 */
function PhotoCapture({
  visible,
  budget,
  onClose,
  onCapture,
}: {
  visible: boolean;
  budget: number;
  onClose: () => void;
  onCapture: (image: ComposerImage) => void;
}) {
  const [permission, requestPermission] = useCameraPermissions();
  const ref = useRef<CameraView>(null);
  const insets = useSafeAreaInsets();
  const pc = useTheComputer();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const close = () => {
    setError(undefined);
    onClose();
  };
  const shoot = async () => {
    const cam = ref.current;
    if (!cam || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      // Not `pictureRef` + `savePictureAsync`: expo-camera 58 on Android turns
      // its fractional quality into 0 (`quality.toInt() * 100`) and recycles the
      // bitmap after one save. A smaller quality is a fresh shot instead.
      for (const quality of SHOT_QUALITIES) {
        const out = await cam.takePictureAsync({ quality, base64: true, shutterSound: false });
        const data = cleanBase64(out?.base64 ?? '');
        if (out && data.startsWith('/9j/') && data.length <= budget) {
          onCapture({ uri: out.uri, mediaType: 'image/jpeg', data });
          close();
          return;
        }
      }
      setError('This photo is too large to add. Remove a photo or send what you have.');
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'The camera could not take a photo');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close} statusBarTranslucent>
      <View style={[styles.cameraScreen, { paddingTop: insets.top + spacing.md, paddingBottom: insets.bottom + spacing.xl }]}>
        <View style={styles.cameraHead}>
          <Text variant="h3" color={colors.onPanel} style={{ flex: 1 }} accessibilityRole="header">
            Attach a photo
          </Text>
          <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close camera">
            <Icon name="x" size={20} color={colors.onPanel} />
          </Pressable>
        </View>
        {!permission ? (
          <ActivityIndicator color={colors.onPanel} style={{ flex: 1 }} />
        ) : permission.granted ? (
          <View style={styles.cameraBox}>
            {visible ? (
              <CameraView
                ref={ref}
                style={StyleSheet.absoluteFill}
                facing="back"
                pictureSize={SHOT_SIZE}
                onMountError={(e) => setError(e.message || 'The camera failed to start')}
              />
            ) : null}
          </View>
        ) : (
          <View style={styles.cameraAsk}>
            <Text variant="body" color={colors.onPanel} center>
              {permission.canAskAgain
                ? `CHERNOBYL needs the camera to take the photo. It goes to ${pc} with your next message.`
                : 'Camera access is off. Turn it on for CHERNOBYL in the system settings to attach photos.'}
            </Text>
            {permission.canAskAgain ? (
              <Button label="Allow camera" variant="primary" ringColor={colors.onPanel} onPress={() => void requestPermission()} />
            ) : null}
          </View>
        )}
        {error ? (
          <Text variant="sm" color={colors.onPanel} center accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
        {permission?.granted ? (
          <Pressable
            onPress={() => void shoot()}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Take photo"
            accessibilityState={{ disabled: busy, busy }}
            style={({ pressed }) => [styles.shutter, pressed && styles.pressed]}
          >
            {busy ? <ActivityIndicator color={colors.panel} /> : null}
          </Pressable>
        ) : null}
      </View>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Task timeline                                                       */
/* ------------------------------------------------------------------ */

export function Timeline({ steps }: { steps: SessionStep[] }) {
  return (
    <View>
      {steps.map((step, i) => {
        const last = i === steps.length - 1;
        return (
          <View key={step.id} style={styles.timelineRow}>
            <View style={styles.timelineGutter}>
              <View
                style={[
                  styles.timelineDot,
                  step.status === 'done' && { backgroundColor: colors.black, borderColor: colors.black },
                  step.status === 'active' && { backgroundColor: colors.white, borderColor: colors.black, borderWidth: 2.5 },
                  step.status === 'pending' && { backgroundColor: colors.white, borderColor: colors.border },
                ]}
              />
              {last ? null : <View style={styles.timelineLine} />}
            </View>
            <Text
              variant={step.status === 'active' ? 'smStrong' : 'sm'}
              color={step.status === 'pending' ? colors.text3 : step.status === 'active' ? colors.text : colors.text2}
              style={{ flex: 1, paddingBottom: last ? 0 : spacing.md }}
            >
              {step.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Output block                                                        */
/* ------------------------------------------------------------------ */

export function OutputBlock({ lines }: { lines: { id: string; text: string; stream: string }[] }) {
  if (lines.length === 0) {
    return (
      <Text variant="sm" color={colors.text3}>
        Output will appear here as soon as the agent starts.
      </Text>
    );
  }
  return (
    <View style={styles.output}>
      {lines.map((line) => (
        <Text
          key={line.id}
          variant="mono"
          color={line.stream === 'stderr' ? colors.error : line.stream === 'system' ? colors.text2 : colors.text}
          style={line.stream === 'system' ? { fontStyle: 'italic' } : undefined}
          selectable
        >
          {line.text}
        </Text>
      ))}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* File row                                                            */
/* ------------------------------------------------------------------ */

export function FileRow({ file }: { file: FileChange }) {
  return (
    <View style={styles.fileRow}>
      <Icon name="file" size={15} color={colors.text3} />
      <Text variant="mono" color={colors.text} numberOfLines={1} style={{ flex: 1 }}>
        {file.path}
      </Text>
      <Text variant="mono" color={colors.success}>
        +{file.additions}
      </Text>
      <Text variant="mono" color={colors.error}>
        -{file.deletions}
      </Text>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Detail row (label/value)                                            */
/* ------------------------------------------------------------------ */

export function DetailRow({
  label,
  value,
  mono = false,
  onPress,
  icon,
}: {
  label: string;
  value: string;
  mono?: boolean;
  onPress?: () => void;
  icon?: IconName;
}) {
  const content = (
    <View style={styles.detailRow}>
      <Text variant="sm" color={colors.text2} style={{ flexShrink: 1, maxWidth: '55%' }}>
        {label}
      </Text>
      <Text
        variant={mono ? 'mono' : 'smStrong'}
        color={colors.text}
        style={{ flex: 1, textAlign: 'right' }}
        numberOfLines={2}
      >
        {value}
      </Text>
      {onPress || icon ? <Icon name={onPress ? 'chevron-right' : (icon as IconName)} size={15} color={colors.text3} /> : null}
    </View>
  );
  if (!onPress) return content;
  return (
    <Pressable onPress={onPress} focusable accessible accessibilityRole="button" style={({ pressed }) => pressed && { opacity: 0.6 }}>
      {content}
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Segmented tabs                                                      */
/* ------------------------------------------------------------------ */

export interface SegmentedTabsProps {
  tabs: { key: string; label: string; badge?: number }[];
  active: string;
  onChange: (key: string) => void;
}

export function SegmentedTabs({ tabs, active, onChange }: SegmentedTabsProps) {
  return (
    <View style={styles.segment} accessibilityRole="tablist">
      {tabs.map((t) => {
        const selected = t.key === active;
        return (
          <Pressable
            key={t.key}
            onPress={() => onChange(t.key)}
            focusable
            accessible
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={t.badge ? `${t.label}, ${t.badge}` : t.label}
            style={[styles.segmentItem, selected && styles.segmentItemActive]}
          >
            <Text
              variant="smStrong"
              color={selected ? colors.white : colors.text2}
              numberOfLines={1}
            >
              {t.label}
              {t.badge ? ` ${t.badge}` : ''}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Styles                                                              */
/* ------------------------------------------------------------------ */

const styles = themed(() => StyleSheet.create({
  tileWrap: { width: 158 },
  tileTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  tile: {
    width: 158,
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    backgroundColor: colors.white,
    padding: spacing.lg,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    backgroundColor: colors.white,
    padding: spacing.lg,
    minHeight: 78,
  },

  sessionRow: { gap: spacing.xs, justifyContent: 'center', paddingVertical: spacing.md },
  sessionHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  sessionMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: 2,
  },

  monoBlock: {
    backgroundColor: colors.panel,
    borderRadius: radii.sm,
    padding: spacing.md,
    gap: 6,
  },

  permCompact: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  permFull: { gap: spacing.md, padding: spacing.lg },
  permHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  permFoot: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },

  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  activityIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface2,
  },

  composerWrap: { gap: 6 },
  composerNote: { paddingHorizontal: spacing.md },
  // one line tall when empty, like any messenger; the text grows it to five lines
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 26,
    backgroundColor: colors.white,
    padding: 3,
  },
  composerInput: {
    flex: 1,
    minHeight: 44,
    maxHeight: 5 * 20 + 24,
    paddingVertical: 12,
    paddingHorizontal: spacing.xs,
    fontSize: typography.body.fontSize,
    lineHeight: 20,
    color: colors.text,
    textAlignVertical: 'center',
  },
  composerInputFirst: { paddingLeft: spacing.md },
  composerIcon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  roundFilled: { backgroundColor: colors.black },
  roundPlain: { borderWidth: 1, borderColor: colors.border, marginRight: spacing.xs },
  pressed: { opacity: 0.7 },
  dimmed: { opacity: 0.4 },
  slashMenu: {
    maxHeight: 180,
    flexGrow: 0,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.sm,
    paddingVertical: spacing.xs,
  },
  slashRow: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md },
  thumbRow: { flexDirection: 'row', gap: spacing.sm },
  thumb: { width: 56, height: 56, borderRadius: radii.sm, overflow: 'hidden', backgroundColor: colors.surface2 },
  thumbImage: { width: '100%', height: '100%' },
  thumbRemove: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 20,
    height: 20,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.black,
  },
  cameraScreen: { flex: 1, backgroundColor: colors.panel, paddingHorizontal: spacing.xl, gap: spacing.lg },
  cameraHead: { flexDirection: 'row', alignItems: 'center' },
  cameraBox: { flex: 1, borderRadius: radii.md, overflow: 'hidden' },
  cameraAsk: { flex: 1, justifyContent: 'center', gap: spacing.lg },
  shutter: {
    alignSelf: 'center',
    width: 72,
    height: 72,
    borderRadius: radii.pill,
    borderWidth: 4,
    borderColor: colors.text3,
    backgroundColor: colors.onPanel,
    alignItems: 'center',
    justifyContent: 'center',
  },

  timelineRow: { flexDirection: 'row', gap: spacing.md },
  timelineGutter: { width: 16, alignItems: 'center' },
  timelineDot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5 },
  timelineLine: { width: 1.5, flex: 1, backgroundColor: colors.border, marginVertical: 3 },

  output: {
    backgroundColor: colors.surface2,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 5,
  },

  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },

  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },

  segment: {
    flexDirection: 'row',
    gap: 4,
    backgroundColor: colors.surface2,
    borderRadius: radii.pill,
    padding: 4,
  },
  segmentItem: {
    // as wide as its words need: equal parts broke a long label in large text
    flexGrow: 1,
    flexShrink: 1,
    minHeight: 38,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  segmentItemActive: { backgroundColor: colors.black },

  metaText: typography.xs,
}));
