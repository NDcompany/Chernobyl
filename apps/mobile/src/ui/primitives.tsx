/**
 * Core primitives: typography, buttons, chips, status markers, search,
 * statistic cards and the RHF-backed text field. Every interactive element
 * exposes real accessibility props and a visible focus ring.
 */
import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text as RNText,
  TextInput,
  View,
} from 'react-native';
import type {
  KeyboardTypeOptions,
  StyleProp,
  TextStyle,
  ViewStyle,
} from 'react-native';
import type { FieldValues, Path, PathValue, UseFormReturn } from 'react-hook-form';
import type { PermissionRisk, Session } from '@chernobyl/protocol';
import { colors, spacing, radii, typography, shadow, themed } from '@/theme/tokens';
import type { TextVariant } from '@/theme/tokens';
import { Icon, type IconName } from '@/ui/icons';
import { transportKind } from '@/data/transport';
import { riskBadge, sessionBadge, type BadgeLook, type BadgeTone } from '@/utils/format';

/* ------------------------------------------------------------------ */
/* Text                                                                */
/* ------------------------------------------------------------------ */

export interface TextProps {
  variant?: TextVariant;
  color?: string;
  center?: boolean;
  children: ReactNode;
  numberOfLines?: number;
  /** 'head' keeps the end of a folder path in view */
  ellipsizeMode?: 'head' | 'middle' | 'tail';
  onPress?: () => void;
  style?: StyleProp<TextStyle>;
  accessibilityRole?: 'text' | 'header' | 'button' | 'none' | 'alert';
  selectable?: boolean;
}

export function Text({
  variant = 'body',
  color = colors.text,
  center,
  children,
  numberOfLines,
  ellipsizeMode,
  onPress,
  style,
  accessibilityRole,
  selectable,
}: TextProps) {
  return (
    <RNText
      numberOfLines={numberOfLines}
      ellipsizeMode={ellipsizeMode}
      onPress={onPress}
      selectable={selectable}
      accessibilityRole={accessibilityRole}
      style={[
        typography[variant],
        { color },
        center ? { textAlign: 'center' } : null,
        style,
      ]}
    >
      {children}
    </RNText>
  );
}

/* ------------------------------------------------------------------ */
/* Button                                                              */
/* ------------------------------------------------------------------ */

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'md' | 'sm';
  loading?: boolean;
  disabled?: boolean;
  icon?: IconName;
  fullWidth?: boolean;
  accessibilityLabel?: string;
  /** colour of the focus ring — use white on dark surfaces */
  ringColor?: string;
  style?: StyleProp<ViewStyle>;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  icon,
  fullWidth = true,
  accessibilityLabel,
  ringColor = colors.black,
  style,
}: ButtonProps) {
  const [focused, setFocused] = useState(false);
  const inactive = disabled || loading;
  const isDark = variant === 'primary';
  const labelColor = inactive ? colors.text3 : isDark ? colors.white : colors.black;

  return (
    <Pressable
      onPress={inactive ? undefined : onPress}
      disabled={inactive}
      focusable
      accessible
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inactive, busy: loading }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.button,
        size === 'md' ? styles.buttonMd : styles.buttonSm,
        variant === 'primary' && styles.buttonPrimary,
        variant === 'secondary' && styles.buttonSecondary,
        variant === 'ghost' && styles.buttonGhost,
        inactive && styles.buttonDisabled,
        fullWidth && styles.buttonFull,
        pressed && !inactive ? { opacity: 0.85 } : null,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={isDark ? colors.white : colors.black} />
      ) : (
        <>
          <RNText
            style={[
              size === 'md' ? typography.bodyStrong : typography.smStrong,
              { color: labelColor, letterSpacing: -0.1 },
            ]}
          >
            {label}
          </RNText>
          {icon ? <Icon name={icon} size={size === 'md' ? 18 : 15} color={labelColor} /> : null}
        </>
      )}
      {focused && !inactive ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            styles.focusRing,
            { borderColor: ringColor, margin: -5 },
          ]}
        />
      ) : null}
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Chip / filters                                                      */
/* ------------------------------------------------------------------ */

export interface ChipProps {
  label: string;
  active?: boolean;
  count?: number;
  /** leading decoration (e.g. an `AgentMark`), hidden from screen readers; the label says it all */
  icon?: ReactNode;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

export function Chip({ label, active = false, count, icon, onPress, style }: ChipProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      focusable={!!onPress}
      accessible
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={count != null ? `${label}, ${count}` : label}
      style={({ pressed }) => [
        styles.chip,
        active && styles.chipActive,
        icon != null && styles.chipIcon,
        pressed && { opacity: 0.8 },
        style,
      ]}
    >
      {icon}
      <RNText style={[typography.smStrong, { color: active ? colors.white : colors.text2 }]}>
        {label}
        {count != null ? ` ${count}` : ''}
      </RNText>
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Status markers                                                      */
/* ------------------------------------------------------------------ */

export type Tone = 'success' | 'warning' | 'error' | 'neutral' | 'inverse';

const TONE_COLOR: Record<Tone, string> = themed(() => ({
  success: colors.success,
  warning: colors.warning,
  error: colors.error,
  neutral: colors.text3,
  inverse: colors.white,
}));

/** A coloured dot, with a word beside it when it has one. For anything in a list use `Badge`. */
export function StatusDot({
  tone = 'neutral',
  label,
  inverse = false,
}: {
  tone?: Tone;
  label?: string;
  inverse?: boolean;
}) {
  return (
    <View style={styles.inline} accessible accessibilityLabel={label ? `${label}` : undefined}>
      <View style={[styles.dot, { backgroundColor: TONE_COLOR[tone] }]} />
      {label ? (
        <Text variant="sm" color={inverse ? colors.onPanel : colors.text2} numberOfLines={1} style={{ flexShrink: 1 }}>
          {label}
        </Text>
      ) : null}
    </View>
  );
}

const BADGE: Record<BadgeTone, { bg: string; fg: string }> = themed(() => ({
  live: { bg: colors.successBg, fg: colors.success },
  attention: { bg: colors.warningBg, fg: colors.warning },
  bad: { bg: colors.errorBg, fg: colors.error },
  quiet: { bg: colors.surface2, fg: colors.text2 },
}));

/**
 * The one badge of the app: every state, risk and mark uses it, so they share a
 * shape, a size and four tones. `inverse` is for the black headers.
 */
export function Badge({
  label,
  tone = 'quiet',
  inverse = false,
  spoken,
}: BadgeLook & {
  inverse?: boolean;
  /** what a screen reader says when the word alone is not enough */
  spoken?: string;
}) {
  const look = BADGE[tone];
  return (
    <View
      style={[styles.badge, inverse ? styles.badgeInverse : { backgroundColor: look.bg }]}
      accessible
      accessibilityLabel={spoken ?? label}
    >
      {tone === 'live' ? <View style={[styles.badgeDot, { backgroundColor: inverse ? colors.live : look.fg }]} /> : null}
      <RNText
        style={[typography.xs, { color: inverse ? colors.onPanel : look.fg, fontWeight: '700' }]}
        numberOfLines={1}
      >
        {label}
      </RNText>
    </View>
  );
}

/** Nothing for a session that is simply there: a badge says something. */
export function SessionBadge({
  session,
  inverse,
}: {
  session: Pick<Session, 'status' | 'livePc'>;
  inverse?: boolean;
}) {
  const look = sessionBadge(session);
  return look ? <Badge {...look} inverse={inverse} /> : null;
}

export function RiskBadge({ risk }: { risk: PermissionRisk }) {
  return <Badge {...riskBadge(risk)} />;
}

/** ADR-009 provenance marker: the entity is demo data (`simulated` on the wire), not a live runtime. */
export function DemoTag() {
  // in the app's own demo every header already says Demo; the tag is for demo data beside a real computer
  if (transportKind() === 'mock') return null;
  return <Badge label="Demo" spoken="Demo: made-up data, not a real agent" />;
}

/* ------------------------------------------------------------------ */
/* Progress                                                            */
/* ------------------------------------------------------------------ */

export function ProgressBar({
  value,
  tone = 'dark',
  label,
  style,
}: {
  value: number;
  /** what it measures, for screen readers */
  label?: string;
  tone?: 'dark' | 'success' | 'warning' | 'error';
  style?: StyleProp<ViewStyle>;
}) {
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <View
      style={[styles.track, style]}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: pct }}
    >
      <View
        style={[
          styles.fill,
          {
            width: `${pct}%`,
            backgroundColor: tone === 'dark' ? colors.black : colors[tone],
          },
        ]}
      />
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

export interface SearchFieldProps {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  onDark?: boolean;
  onSubmit?: () => void;
  style?: StyleProp<ViewStyle>;
}

export function SearchField({
  value,
  onChangeText,
  placeholder = 'Search…',
  onDark = false,
  onSubmit,
  style,
}: SearchFieldProps) {
  return (
    <View
      style={[
        styles.search,
        !onDark && { borderColor: colors.border, borderWidth: 1 },
        style,
      ]}
    >
      <Icon name="search" size={18} color={colors.text3} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        placeholderTextColor={colors.text3}
        returnKeyType="search"
        accessible
        accessibilityLabel={placeholder}
        style={[styles.searchInput, { color: colors.text }]}
        autoCorrect={false}
      />
      {value.length > 0 ? (
        <Pressable
          onPress={() => onChangeText('')}
          hitSlop={16}
          accessible
          accessibilityRole="button"
          accessibilityLabel="Clear search"
        >
          <Icon name="x" size={16} color={colors.text3} />
        </Pressable>
      ) : null}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Section title                                                       */
/* ------------------------------------------------------------------ */

export function SectionTitle({
  children,
  actionLabel,
  onAction,
  style,
}: {
  children: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.sectionRow, style]}>
      <Text variant="h3" accessibilityRole="header">
        {children}
      </Text>
      {actionLabel && onAction ? (
        <Pressable onPress={onAction} hitSlop={14} accessible accessibilityRole="button">
          <Text variant="smStrong" color={colors.text2}>
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* RHF text field                                                      */
/* ------------------------------------------------------------------ */

export interface TextFieldProps<T extends FieldValues> {
  form: UseFormReturn<T>;
  name: Path<T>;
  label?: string;
  placeholder?: string;
  hint?: string;
  secureTextEntry?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  multiline?: boolean;
  onSubmitEditing?: () => void;
  /** beside the label: the microphone */
  accessory?: ReactNode;
}

export function TextField<T extends FieldValues>({
  form,
  name,
  label,
  placeholder,
  hint,
  secureTextEntry,
  keyboardType,
  autoCapitalize = 'sentences',
  multiline = false,
  onSubmitEditing,
  accessory,
}: TextFieldProps<T>) {
  const error = form.formState.errors[name];
  const value = form.watch(name);
  return (
    <View style={{ gap: 6 }}>
      {label ? (
        <View style={styles.sectionRow}>
          <Text variant="smStrong" color={colors.text} style={{ flexShrink: 1 }}>
            {label}
          </Text>
          {accessory}
        </View>
      ) : null}
      <TextInput
        value={value == null ? '' : String(value)}
        onChangeText={(t) =>
          form.setValue(name, t as PathValue<T, Path<T>>, { shouldDirty: true })
        }
        placeholder={placeholder}
        placeholderTextColor={colors.text3}
        secureTextEntry={secureTextEntry}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        multiline={multiline}
        onSubmitEditing={onSubmitEditing}
        accessible
        accessibilityLabel={label ?? placeholder}
        accessibilityHint={error ? String(error.message) : undefined}
        style={[
          styles.input,
          multiline && styles.inputMultiline,
          !!error && { borderColor: colors.error },
        ]}
      />
      {error ? (
        <Text variant="xs" color={colors.error} accessibilityRole="alert">
          {String(error.message)}
        </Text>
      ) : hint ? (
        <Text variant="xs" color={colors.text3}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Styles                                                              */
/* ------------------------------------------------------------------ */

const styles = themed(() => StyleSheet.create({
  inline: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },

  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: radii.md,
    borderWidth: 1,
    position: 'relative',
  },
  buttonMd: { minHeight: 52, paddingHorizontal: 22 },
  buttonSm: { minHeight: 44, paddingHorizontal: 14, borderRadius: radii.sm },
  buttonPrimary: { backgroundColor: colors.black, borderColor: colors.black },
  buttonSecondary: { backgroundColor: colors.white, borderColor: colors.black },
  buttonGhost: { backgroundColor: 'transparent', borderColor: 'transparent' },
  buttonDisabled: { backgroundColor: colors.surface2, borderColor: colors.border },
  buttonFull: { alignSelf: 'stretch' },
  focusRing: {
    position: 'absolute',
    borderWidth: 2,
    borderRadius: radii.lg,
  },

  chip: {
    minHeight: 40,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: colors.black, borderColor: colors.black },
  chipIcon: { flexDirection: 'row', gap: spacing.sm, paddingLeft: spacing.md },

  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 22,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    alignSelf: 'flex-start',
  },
  badgeInverse: { borderWidth: 1, borderColor: colors.onPanel2 },
  badgeDot: { width: 6, height: 6, borderRadius: 3 },

  track: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.track,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: 3 },

  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 46,
    borderRadius: radii.sm,
    backgroundColor: colors.white,
    paddingHorizontal: 14,
  },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 0 },

  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },

  input: {
    minHeight: 50,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    backgroundColor: colors.white,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: colors.text,
  },
  inputMultiline: { minHeight: 110, textAlignVertical: 'top' },
}));

export { shadow };
