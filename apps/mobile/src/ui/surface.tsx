/**
 * Screen-level surfaces: layout shell, page header, card, empty state,
 * toast host and confirmation modal.
 */
import type { ReactNode, RefObject } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import type { ScrollViewInstance, StyleProp, ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useIsFocused, useRouter, useSegments } from 'expo-router';
import { colors, spacing, radii, shadow, TAB_BAR_HEIGHT, themed } from '@/theme/tokens';
import { Button, Text } from '@/ui/primitives';
import { Contours } from '@/ui/graphics';
import { Icon, type IconName } from '@/ui/icons';
import { useAppStore } from '@/store/appStore';
import { transportKind } from '@/data/transport';
import { useSnapshot } from '@/data/state';
import { hasSimulatedData } from '@/data/selectors';
import { useKeyboardOpen } from '@/hooks/useReducedMotion';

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
/* Page header                                                         */
/* ------------------------------------------------------------------ */

export interface PageHeaderProps {
  title?: string;
  subtitle?: string;
  /** decoration before the subtitle, e.g. the agent's `AgentMark` */
  subtitleIcon?: ReactNode;
  /** undefined → router.back(); null → no back button */
  onBack?: (() => void) | null;
  right?: ReactNode;
  dark?: boolean;
  bordered?: boolean;
}

export function PageHeader({ title, subtitle, subtitleIcon, onBack, right, dark = false, bordered = true }: PageHeaderProps) {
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
        <SimulationBadge inverse={dark} />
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
  /** the session's status pill */
  status?: ReactNode;
  /** opens the session's menu; no button without it */
  onMenu?: () => void;
}

/** One 52 dp row on the black panel (a session, an agent), so the content gets the screen; the rest is in the menu. */
export function SessionHeader({ title, subtitle, subtitleIcon, status, onMenu }: SessionHeaderProps) {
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
          <SimulationBadge inverse />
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

export function ToastHost() {
  const toasts = useAppStore((s) => s.toasts);
  const dismiss = useAppStore((s) => s.dismissToast);
  const insets = useSafeAreaInsets();
  const segments = useSegments();
  const onTabs = segments[0] === '(tabs)';
  if (toasts.length === 0) return null;

  const bottom = insets.bottom + (onTabs ? TAB_BAR_HEIGHT + spacing.md : spacing.lg);

  return (
    <View
      pointerEvents="box-none"
      style={[StyleSheet.absoluteFill, { justifyContent: 'flex-end', paddingHorizontal: spacing.lg, paddingBottom: bottom, zIndex: 50 }]}
    >
      {toasts.map((t) => (
        <Pressable
          key={t.id}
          onPress={() => dismiss(t.id)}
          accessibilityRole="alert"
          style={[
            styles.toast,
            shadow.lift,
            t.tone === 'error' && { borderLeftWidth: 4, borderLeftColor: colors.error },
            t.tone === 'success' && { borderLeftWidth: 4, borderLeftColor: colors.success },
            t.tone === 'warning' && { borderLeftWidth: 4, borderLeftColor: colors.warning },
          ]}
        >
          <Text variant="smStrong" color={colors.white} style={{ flex: 1 }} numberOfLines={3}>
            {t.message}
          </Text>
          <Icon name="x" size={14} color={colors.text3} />
        </Pressable>
      ))}
    </View>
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
  const fg = inverse ? colors.onPanel2 : colors.text2;
  return (
    <View
      style={[styles.simBadge, { borderColor: fg }]}
      accessible
      accessibilityRole="text"
      accessibilityLabel="Demo: showing made-up data, not a real agent"
    >
      <Icon name="eye" size={11} color={fg} />
      <Text variant="xs" color={fg}>
        Demo
      </Text>
    </View>
  );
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

  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.black,
    borderRadius: radii.sm + 2,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    marginTop: spacing.sm,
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
  simBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 1,
  },
}));
