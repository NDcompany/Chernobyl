/**
 * ADR-016 Files / Changes pieces, presentational (data via props; pure
 * logic in `src/utils/workspace.ts`).
 */
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import type { GitFile } from '@chernobyl/protocol';
import { starting, useTheComputer } from '@/data/computer';
import { colors, radii, spacing, themed } from '@/theme/tokens';
import { gitStatusLabel, lineChunks } from '@/utils/workspace';
import { Text } from '@/ui/primitives';
import { EmptyState } from '@/ui/surface';

/** ADR-009: the demo has no files; an unknown folder id is said plainly. */
export function WorkspaceUnavailable({ known, enabled }: { known: boolean; enabled: boolean }) {
  const pc = useTheComputer();
  return enabled && !known ? (
    <EmptyState icon="folder" title="Folder not found" caption={`${starting(pc)} no longer shares it, or its agent is offline.`} />
  ) : (
    <EmptyState icon="monitor" title="Not available here" caption={`${starting(pc)} does not share files and changes for this session.`} />
  );
}

/**
 * A text file: mono on black like the transcript's code blocks, long lines
 * scroll sideways. Lines end in a space (the code-block trick against
 * Android's pixel rounding) and render in chunks, so no single Text holds a
 * 256 KB file.
 */
export function CodeView({ content }: { content: string }) {
  const chunks = useMemo(() => lineChunks(content), [content]);
  return (
    <ScrollView horizontal nestedScrollEnabled style={styles.code} contentContainerStyle={styles.codeInner}>
      <View>
        {chunks.map((c, i) => (
          <Text key={i} variant="mono" color={colors.onPanel} selectable>
            {c.replace(/\n/g, ' \n')}{' '}
          </Text>
        ))}
      </View>
    </ScrollView>
  );
}

export interface GitFileRowProps {
  file: GitFile;
  /** Stage / Unstage; absent for conflicts (resolved on the computer) */
  action?: { label: string; onPress: () => void; disabled?: boolean };
  /** tap the path: show the diff or open the file */
  onOpen?: () => void;
  open?: boolean;
  last?: boolean;
}

/** One changed file: path, what happened to it (middle-truncated), and its toggle. */
export function GitFileRow({ file, action, onOpen, open = false, last = false }: GitFileRowProps) {
  const label = gitStatusLabel(file.status);
  return (
    <View style={[styles.fileRow, !last && styles.divider]}>
      <Pressable
        onPress={onOpen}
        disabled={!onOpen}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${label}: ${file.path}${file.origPath ? `, from ${file.origPath}` : ''}`}
        style={({ pressed }) => [styles.fileMain, pressed && styles.pressed]}
      >
        <View style={styles.flex}>
          <Text variant="mono" numberOfLines={1} ellipsizeMode="middle">
            {file.path}
          </Text>
          <Text variant="xs" color={file.status === 'U' ? colors.error : colors.text2} numberOfLines={1} ellipsizeMode="middle">
            {file.origPath ? `${label}, was ${file.origPath}` : label}
          </Text>
        </View>
      </Pressable>
      {action ? (
        <Pressable
          onPress={action.onPress}
          disabled={action.disabled}
          accessibilityRole="button"
          accessibilityLabel={`${action.label} ${file.path}`}
          style={({ pressed }) => [styles.toggle, (pressed || action.disabled) && styles.pressed]}
        >
          <Text variant="smStrong">{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.6 },
  code: { backgroundColor: colors.panel, borderRadius: radii.sm },
  codeInner: { padding: spacing.md },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48 },
  fileMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  toggle: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.black,
  },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
}));
