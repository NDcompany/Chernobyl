/** Several computers, one on screen (ADR-030): which one it is, the way to another, and who else waits. */
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { showComputer, openOn } from '@/data/links';
import { useAppStore, type KnownComputer, type LinkGlance } from '@/store/appStore';
import { useScheme } from '@/theme/scheme';
import { colors, spacing, themed } from '@/theme/tokens';
import { transportTone } from '@/utils/format';
import { Icon } from '@/ui/icons';
import { StatusDot, Text } from '@/ui/primitives';
import { Card } from '@/ui/surface';
import { SessionMenu } from '@/ui/transcript';

/** The name of the computer on screen when there are several; with one it goes without saying. */
export function useWhichComputer(): string | undefined {
  return useAppStore((s) => (s.computers.length > 1 ? s.computer || 'New computer' : undefined));
}

export const computerName = (c: KnownComputer): string => c.name || 'New computer';

const requests = (n: number): string => (n === 1 ? '1 request' : `${n} requests`);

function how(g: LinkGlance | undefined): string {
  if (g?.connection === 'denied') return 'Not allowed';
  if (g?.connection !== 'connected') return 'Connecting';
  return g.waiting ? requests(g.waiting) : 'Connected';
}

/** Name and state of the computer on screen; with several, a tap shows the others. */
export function ComputerSwitch({ label, inverse = false }: { label?: string; inverse?: boolean }) {
  useScheme();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const which = useWhichComputer();
  const connection = useAppStore((s) => s.connection);
  const all = useAppStore((s) => s.computers);
  const shown = useAppStore((s) => s.shown);
  const glances = useAppStore((s) => s.links);
  const dot = <StatusDot tone={transportTone(connection)} label={label ?? which} inverse={inverse} />;
  if (!which) return label ? dot : null;
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={`${label ?? which}. Show another computer`}
        style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
      >
        {dot}
        <Icon name="chevron-down" size={14} color={inverse ? colors.onPanel : colors.text2} />
      </Pressable>
      <SessionMenu
        visible={open}
        title="Your computers"
        onClose={() => setOpen(false)}
        items={[
          ...all.map((c) => ({
            key: c.id,
            label: computerName(c),
            icon: 'monitor' as const,
            value: c.id === shown ? 'On screen' : how(glances[c.id]),
            onPress:
              c.id === shown
                ? undefined
                : () => {
                    setOpen(false);
                    showComputer(c.id);
                  },
          })),
          {
            label: 'Add a computer',
            icon: 'plus' as const,
            onPress: () => {
              setOpen(false);
              router.push('/connect-host');
            },
          },
        ]}
      />
    </>
  );
}

/** One card for each computer that is not on screen and has requests. */
export function OthersWaiting() {
  const all = useAppStore((s) => s.computers);
  const shown = useAppStore((s) => s.shown);
  const glances = useAppStore((s) => s.links);
  return all
    .filter((c) => c.id !== shown && glances[c.id]?.waiting)
    .map((c) => (
      <Card
        key={c.id}
        onPress={() => openOn(c.id, '/approvals')}
        accessibilityLabel={`${computerName(c)} needs you, ${requests(glances[c.id].waiting)}`}
        style={styles.other}
      >
        <Icon name="monitor" size={20} color={colors.black} />
        <View style={styles.text}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {computerName(c)} needs you
          </Text>
          <Text variant="xs" color={colors.text2}>
            {requests(glances[c.id].waiting)}
          </Text>
        </View>
        <Icon name="chevron-right" size={18} color={colors.text3} />
      </Card>
    ));
}

/** How many requests wait on the computers that are not on screen. */
export function useWaitingElsewhere(): number {
  return useAppStore((s) =>
    s.computers.reduce((n, c) => (c.id === s.shown ? n : n + (s.links[c.id]?.waiting ?? 0)), 0),
  );
}

const styles = themed(() => StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%' },
  other: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  text: { flex: 1, gap: 2 },
}));
