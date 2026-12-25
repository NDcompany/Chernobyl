/**
 * Screen-level surfaces: layout shell, page header, card, empty state,
 * toast host and confirmation modal.
 */
import { useCallback, useEffect, useState, type ReactNode, type RefObject } from 'react';
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import type { ScrollViewInstance, StyleProp, ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useIsFocused, useRouter } from 'expo-router';
import { colors, spacing, radii, shadow, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { Badge, Button, Text } from '@/ui/primitives';
import { Contours } from '@/ui/graphics';
import { Icon, type IconName } from '@/ui/icons';
import { useAppStore, type ToastItem, type ToastTone } from '@/store/appStore';
import { transportKind } from '@/data/transport';
import { useSnapshot } from '@/data/state';
import { hasSimulatedData } from '@/data/selectors';
import { starting, useTheComputer } from '@/data/computer';
import { useKeyboardOpen, useNow, useReducedMotion } from '@/hooks/useReducedMotion';

/* ------------------------------------------------------------------ */
/* Screen                                                              */
/* ------------------------------------------------------------------ */

export interface ScreenProps {
  children: ReactNode;
  /** fixed element rendered above the scrollable body (e.g. a dark header) */
  header?: ReactNode;
  /** pinned element rendered below the body (e.g. a composer) */
  footer?: ReactNode;
  scroll?: boolean;
  padded?: boolean;
  background?: string;
  /** include the top safe-area inset (false when the screen draws its own dark header) */
  safeTop?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  /** extra bottom space, e.g. tab-bar clearance */
  bottomInset?: number;
  /** caller-managed ref for auto-scrolling the body (e.g. live output) */
  scrollRef?: RefObject<ScrollViewInstance | null>;
  /** the line about a lost connection; off where the screen is about the connection itself */
  strip?: boolean;
}

export function Screen({
  children,
  header,
  footer,
  scroll = true,
  padded = true,
  background = colors.white,
  safeTop = true,
  contentStyle,
  bottomInset = 0,
  scrollRef,
  strip = true,
}: ScreenProps) {
  const insets = useSafeAreaInsets();
  const horizontal = padded ? spacing.xl : 0;
  const keyboard = useKeyboardOpen();
  // three-button navigation (48 dp; the gesture bar is about 24): text must not run under the buttons
  const buttons = !bottomInset && !keyboard && insets.bottom > 32;
  const body = scroll ? (
    <ScrollView
      ref={scrollRef}
      style={{ flex: 1 }}
      contentContainerStyle={[
        {
          paddingHorizontal: horizontal,
          paddingTop: header ? spacing.lg : spacing.xl,
          paddingBottom: spacing.xxxl + bottomInset + (footer || buttons ? 0 : insets.bottom),
          gap: spacing.xl,
        },
        contentStyle,
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1, paddingHorizontal: horizontal }, contentStyle]}>{children}</View>
  );

  return (
    <SafeAreaView
      edges={safeTop ? ['top'] : []}
      style={{ flex: 1, backgroundColor: background }}
    >
      {/* one quiet pattern behind the whole page: boxed into a card it ended in a hard edge */}
      {scroll ? <Contours variant="frame" style={{ opacity: 0.1 }} /> : null}
      {header}
      {header && strip ? <ConnectionStrip /> : null}
      {/* Android too: edge-to-edge (edgeToEdgeEnabled) means adjustResize no longer shrinks the window */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        {body}
        {footer ? (
          <View
            style={{
              paddingHorizontal: horizontal,
              paddingTop: spacing.sm,
              // the open keyboard already covers the navigation bar
              paddingBottom: spacing.sm + (keyboard ? 0 : insets.bottom),
              backgroundColor: background,
            }}
          >
            {footer}
          </View>
        ) : buttons ? (
          <View style={{ height: insets.bottom, backgroundColor: background }} />
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/* ------------------------------------------------------------------ */
/* Lost connection                                                     */
/* ------------------------------------------------------------------ */

/** A drop shorter than this heals by itself and is not worth a word. */
export const DOWN_WORTH_MS = 8000;

/** One line under the header while the computer is out of reach; nothing while all is well. */
export function ConnectionStrip() {
  const down = useAppStore((s) => s.downSince !== null);
  useAppStore((s) => s.connection); // pairing swaps the demo for a real computer
  return down && transportKind() !== 'mock' ? <DownLine /> : null;
}

function DownLine() {
  const router = useRouter();
  const denied = useAppStore((s) => s.connection === 'denied');
  const since = useAppStore((s) => s.downSince) ?? 0;
  const now = useNow(1000);
  const name = useTheComputer();
  if (!denied && now - since < DOWN_WORTH_MS) return null;
  return (
    <Pressable
      onPress={() => router.push(denied ? '/connect-host' : '/settings/hosts')}
      accessibilityRole="button"
      accessibilityLiveRegion="polite"
      style={({ pressed }) => [styles.strip, pressed && { opacity: 0.7 }]}
    >
      <Icon name={denied ? 'lock' : 'refresh'} size={15} color={colors.warning} />
      <Text variant="smStrong" color={colors.warning} style={{ flex: 1 }} numberOfLines={2}>
        {denied ? `${starting(name)} no longer allows this phone. Scan a new code` : `Can’t reach ${name}. Trying again…`}
      </Text>
      <Icon name="chevron-right" size={15} color={colors.warning} />
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Page header                                                         */
/* ------------------------------------------------------------------ */

export interface PageHeaderProps {
  title?: string;
  subtitle?: string;
  /** decoration before the subtitle, e.g. the agent's `AgentMark` */
  subtitleIcon?: ReactNode;
  /** under the title, e.g. `ComputerSwitch` */
  below?: ReactNode;
  /** undefined → router.back(); null → no back button */
  onBack?: (() => void) | null;
  right?: ReactNode;
  dark?: boolean;
  bordered?: boolean;
}

export function PageHeader({ title, subtitle, subtitleIcon, below, onBack, right, dark = false, bordered = true }: PageHeaderProps) {
  const router = useRouter();
  const showBack = onBack !== null;
  const handleBack = onBack ?? (() => router.back());
  const fg = dark ? colors.onPanel : colors.black;
  const fg2 = dark ? colors.onPanel2 : colors.text2;

  return (
    <View
      style={[
        styles.header,
        bordered && !dark && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
      ]}
    >
      {showBack ? (
        <Pressable
          onPress={handleBack}
          hitSlop={10}
          focusable
          accessible
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={({ pressed }) => [
            styles.headerBtn,
            !dark && { borderWidth: 1, borderColor: colors.border },
            pressed && { opacity: 0.6 },
          ]}
        >
          <Icon name="chevron-left" size={20} color={fg} />
        </Pressable>
      ) : (
        <View style={styles.headerBtn} />
      )}
      <View style={{ flex: 1, alignItems: 'center' }}>
        {title ? (
          <Text variant="h3" color={fg} numberOfLines={1} accessibilityRole="header">
            {title}
          </Text>
        ) : null}
        {subtitle ? (
          <View style={styles.headerSubtitle}>
            {subtitleIcon}
            <Text variant="xs" color={fg2} numberOfLines={1} style={{ flexShrink: 1 }}>
              {subtitle}
            </Text>
          </View>
        ) : null}
        {below}
        <View>
          <SimulationBadge inverse={dark} />
        </View>
      </View>
      {/* a status pill is wider than the 44 px button slot: let it size itself */}
      <View style={right ? styles.headerRight : styles.headerBtn}>{right}</View>
    </View>
  );
}

export interface SessionHeaderProps {
  title: string;
  subtitle: string;
  subtitleIcon?: ReactNode;
  /** the session's badge */
  status?: ReactNode;
  /** something that must not be missed, on a line of its own */
  note?: string;
  /** opens the session's menu; no button without it */
  onMenu?: () => void;
}

/** One 52 dp row on the black panel (a session, an agent), so the content gets the screen; the rest is in the menu. */
export function SessionHeader({ title, subtitle, subtitleIcon, status, note, onMenu }: SessionHeaderProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.sessionHeader, { paddingTop: insets.top }]}>
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/sessions'))}
        accessibilityRole="button"
        accessibilityLabel="Go back"
        style={({ pressed }) => [styles.headerBtn, pressed && { opacity: 0.6 }]}
      >
        <Icon name="chevron-left" size={22} color={colors.onPanel} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" color={colors.onPanel} numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
        <View style={styles.headerSubtitle}>
          {subtitleIcon}
          <Text variant="xs" color={colors.onPanel2} numberOfLines={1} style={{ flexShrink: 1 }}>
            {subtitle}
          </Text>
        </View>
        <View style={styles.headerSubtitle}>
          <SimulationBadge inverse />
          {note ? (
            <Text variant="xs" color={colors.onPanel} numberOfLines={1} style={{ flexShrink: 1 }}>
              {note}
            </Text>
          ) : null}
        </View>
      </View>
      <View>{status}</View>
      {onMenu ? (
        <Pressable
          onPress={onMenu}
          accessibilityRole="button"
          accessibilityLabel="Session menu"
          style={({ pressed }) => [styles.headerBtn, pressed && { opacity: 0.6 }]}
        >
          <Icon name="more" size={22} strokeWidth={2.6} color={colors.onPanel} />
        </Pressable>
      ) : (
        <View style={{ width: spacing.sm }} />
      )}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Card                                                                */
/* ------------------------------------------------------------------ */

export interface CardProps {
  children: ReactNode;
  onPress?: () => void;
  /** thin black outline instead of the default grey hairline */
  strong?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

export function Card({ children, onPress, strong = false, style, accessibilityLabel }: CardProps) {
  const base = [styles.card, strong && styles.cardStrong, style];
  if (!onPress) {
    return <View style={base}>{children}</View>;
  }
  return (
    <Pressable
      onPress={onPress}
      focusable
      accessible
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [base, pressed && { opacity: 0.85 }]}
    >
      {children}
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Empty state                                                         */
/* ------------------------------------------------------------------ */

export interface EmptyStateProps {
  icon?: IconName;
  title: string;
  caption?: string;
  actionLabel?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
}

export function EmptyState({
  icon = 'search',
  title,
  caption,
  actionLabel,
  onAction,
  style,
}: EmptyStateProps) {
  return (
    <View style={[styles.empty, style]}>
      <View
        style={{
          width: 60,
          height: 60,
          borderRadius: 30,
          borderWidth: 1,
          borderColor: colors.black,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.white,
        }}
      >
        <Icon name={icon} size={24} color={colors.black} />
      </View>
      <Text variant="h3" center style={{ marginTop: spacing.lg }}>
        {title}
      </Text>
      {caption ? (
        <Text variant="sm" color={colors.text2} center style={{ marginTop: spacing.xs, maxWidth: 300 }}>
          {caption}
        </Text>
      ) : null}
      {actionLabel && onAction ? (
        <Button
          label={actionLabel}
          onPress={onAction}
          variant="secondary"
          size="md"
          style={{ marginTop: spacing.xl, alignSelf: 'stretch' }}
        />
      ) : null}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

const TOAST_ICON: Record<ToastTone, IconName> = { default: 'bell', success: 'check', warning: 'clock', error: 'x' };

/**
 * What just happened, sliding in under the clock: an icon, one line, maybe a
 * quiet second one and a button. It leaves by itself, on a tap or on a swipe up.
 */
export function ToastHost() {
  useScheme();
  const toasts = useAppStore((s) => s.toasts);
  const insets = useSafeAreaInsets();
  if (toasts.length === 0) return null;
  return (
    <View pointerEvents="box-none" style={[styles.toasts, { top: insets.top + spacing.sm }]}>
      {toasts.map((t) => (
        <Toast key={t.id} toast={t} />
      ))}
    </View>
  );
}

const toastMs = (t: ToastItem) => (t.action ? 7000 : t.tone === 'error' || t.detail ? 5500 : 3500);

function Toast({ toast }: { toast: ToastItem }) {
  const dismiss = useAppStore((s) => s.dismissToast);
  const reduced = useReducedMotion();
  // 0 above the screen, 1 in place
  const [shown] = useState(() => new Animated.Value(0));
  const [drag] = useState(() => new Animated.Value(0));

  // twice does no harm: the second one ends where the first does
  const leave = useCallback(() => {
    Animated.timing(shown, {
      toValue: 0,
      duration: reduced ? 0 : 180,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(() => dismiss(toast.id));
  }, [dismiss, reduced, shown, toast.id]);

  useEffect(() => {
    Animated.timing(shown, {
      toValue: 1,
      duration: reduced ? 0 : 280,
      easing: Easing.out(Easing.back(1.1)),
      useNativeDriver: true,
    }).start();
    const timer = setTimeout(leave, toastMs(toast));
    return () => clearTimeout(timer);
  }, [leave, reduced, shown, toast]);

  const [pan] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 6,
      onPanResponderMove: (_, g) => drag.setValue(Math.min(0, g.dy)),
      onPanResponderRelease: (_, g) => {
        if (g.dy < -18) leave();
        else Animated.spring(drag, { toValue: 0, useNativeDriver: true }).start();
      },
    }),
  );

  const fill =
    toast.tone === 'error' ? colors.errorBg : toast.tone === 'warning' ? colors.warningBg : toast.tone === 'success' ? colors.successBg : colors.surface2;
  const ink =
    toast.tone === 'error' ? colors.error : toast.tone === 'warning' ? colors.warning : toast.tone === 'success' ? colors.success : colors.black;

  return (
    <Animated.View
      {...pan.panHandlers}
      style={{
        width: '100%',
        alignItems: 'center',
        opacity: shown,
        transform: [{ translateY: Animated.add(drag, shown.interpolate({ inputRange: [0, 1], outputRange: [-90, 0] })) }],
      }}
    >
      <Pressable
        onPress={leave}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        accessibilityLabel={toast.detail ? `${toast.message}. ${toast.detail}` : toast.message}
        style={[styles.toast, shadow.lift]}
      >
        <View style={[styles.toastIcon, { backgroundColor: fill }]}>
          <Icon name={toast.icon ?? TOAST_ICON[toast.tone]} size={18} strokeWidth={2} color={ink} />
        </View>
        <View style={{ flex: 1, gap: 1 }}>
          <Text variant="smStrong" numberOfLines={3}>
            {toast.message}
          </Text>
          {toast.detail ? (
            <Text variant="xs" color={colors.text2} numberOfLines={2}>
              {toast.detail}
            </Text>
          ) : null}
        </View>
        {toast.action ? (
          <Pressable
            onPress={() => {
              toast.action?.run();
              leave();
            }}
            accessibilityRole="button"
            accessibilityLabel={toast.action.label}
            style={({ pressed }) => [styles.toastAction, pressed && { opacity: 0.7 }]}
          >
            <Text variant="smStrong" color={colors.white}>
              {toast.action.label}
            </Text>
          </Pressable>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

/* ------------------------------------------------------------------ */
/* Confirmation modal                                                  */
/* ------------------------------------------------------------------ */

export interface ConfirmModalProps {
  visible: boolean;
  title: string;
  message: string;
  /** scope / safety explanation shown under the message */
  note?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  visible,
  title,
  message,
  note,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
      <Pressable style={styles.overlay} onPress={busy ? undefined : onCancel} accessibilityLabel="Dismiss dialog">
        <Pressable style={[styles.dialog, shadow.lift]} onPress={() => undefined} accessibilityViewIsModal>
          <Text variant="h2">{title}</Text>
          <Text variant="body" color={colors.text2}>
            {message}
          </Text>
          {note ? (
            <View style={styles.note}>
              <Icon name="eye" size={16} color={colors.text2} />
              <Text variant="xs" color={colors.text2} style={{ flex: 1 }}>
                {note}
              </Text>
            </View>
          ) : null}
          <View style={{ gap: spacing.sm, marginTop: spacing.sm }}>
            <Button label={confirmLabel} onPress={onConfirm} loading={busy} />
            <Button label={cancelLabel} onPress={onCancel} variant="secondary" disabled={busy} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Styles                                                              */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Simulation badge (ADR-009)                                          */
/*                                                                     */
/* Persistent, visible "Simulation" indication wherever state or       */
/* approvals are shown. Hidden on onboarding (the demo is the point).  */
/* Shown while the app's own mock transport is active OR while the     */
/* snapshot carries any `simulated` host/agent — a real companion      */
/* serving its demo adapter is still a simulation (provenance travels  */
/* with the data). The transport is a render-time read (set at boot);  */
/* the snapshot subscription keeps the provenance check current.       */
/* ------------------------------------------------------------------ */

/** The round + in a page header: starts a new task. */
export function NewTaskButton() {
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.push('/new-task')}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel="Start a new task"
      style={({ pressed }) => [styles.newTask, pressed && { opacity: 0.6 }]}
    >
      <Icon name="plus" size={20} color={colors.white} />
    </Pressable>
  );
}

/** Drawn by `PageHeader` and Home's header, in the flow, so it never covers a button. */
export function SimulationBadge({ inverse = false }: { inverse?: boolean }) {
  // Re-render when the transport lifecycle changes: pairing swaps mock →
  // live mid-session. Over a real connection the badge shows only while the
  // data itself is marked simulated (ADR-009).
  useAppStore((s) => s.connection);
  const simulatedData = hasSimulatedData(useSnapshot());
  if (transportKind() !== 'mock' && !simulatedData) return null;
  return <Badge label="Demo" inverse={inverse} spoken="Demo: showing made-up data, not a real agent" />;
}

/** White clock and icons over a dark header, only while that screen is the one on screen. */
export function LightStatusBar() {
  return useIsFocused() ? <StatusBar style="light" /> : null;
}

const styles = themed(() => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xs,
    minHeight: 52,
  },
  sessionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.xs,
    paddingBottom: spacing.xs,
    backgroundColor: colors.panel,
  },
  headerSubtitle: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%' },
  headerBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newTask: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.black,
  },
  headerRight: {
    minWidth: 44,
    height: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },

  card: {
    backgroundColor: colors.white,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  cardStrong: { borderColor: colors.black, borderWidth: 1.5 },

  empty: {
    alignItems: 'center',
    paddingVertical: spacing.huge,
    paddingHorizontal: spacing.xl,
    gap: spacing.xs,
    overflow: 'hidden',
    borderRadius: radii.lg,
  },

  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    backgroundColor: colors.warningBg,
  },
  toasts: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
    zIndex: 50,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    width: '100%',
    maxWidth: 440,
    minHeight: 56,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    paddingVertical: spacing.sm,
  },
  toastIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toastAction: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.black,
  },

  overlay: {
    flex: 1,
    backgroundColor: 'rgba(5,5,5,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  dialog: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: colors.white,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.black,
    padding: spacing.xl,
    gap: spacing.md,
  },
  note: {
    flexDirection: 'row',
    gap: spacing.sm,
    backgroundColor: colors.surface2,
    borderRadius: radii.sm,
    padding: spacing.md,
    alignItems: 'flex-start',
  },
}));
