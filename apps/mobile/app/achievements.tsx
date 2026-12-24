/** Achievements: the rank, a few numbers, what is earned and what is left. */
import { StyleSheet, View } from 'react-native';
import { Redirect } from 'expo-router';
import { colors, radii, spacing, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore } from '@/store/appStore';
import { transportKind } from '@/data/transport';
import { ACHIEVEMENTS, RANKS, rankOf } from '@/utils/achievements';
import { ProgressBar, Text } from '@/ui/primitives';
import { Card, PageHeader, Screen } from '@/ui/surface';
import { RankCard } from '@/ui/rank';
import { Icon } from '@/ui/icons';

export default function AchievementsScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  const stats = useAppStore((s) => s.stats);
  if (!authed) return <Redirect href="/sign-in" />;

  const rank = rankOf(stats);
  // the newest first, then the ones still to earn in their own order
  const list = [...ACHIEVEMENTS].sort((a, b) => (stats.earned[b.id] ?? 0) - (stats.earned[a.id] ?? 0));
  const numbers: [string, number][] = [
    ['Messages', stats.prompts],
    ['Tasks started', stats.sessions],
    ['Requests answered', stats.answers],
    ['Days in a row', stats.streak],
  ];

  return (
    <Screen header={<PageHeader title="Achievements" />}>
      <RankCard stats={stats} />

      <View style={styles.numbers}>
        {numbers.map(([label, n]) => (
          <View key={label} style={styles.number} accessible accessibilityLabel={`${label}: ${n}`}>
            <Text variant="h2">{n.toLocaleString('en')}</Text>
            <Text variant="xs" color={colors.text2}>
              {label}
            </Text>
          </View>
        ))}
      </View>

      <Card style={styles.list}>
        {list.map((a, i) => {
          const at = stats.earned[a.id];
          const done = Math.min(a.goal, a.count(stats));
          return (
            <View
              key={a.id}
              style={[styles.row, i < list.length - 1 && styles.divider]}
              accessible
              accessibilityLabel={`${a.title}. ${a.how}. ${at ? 'Earned' : `${done} of ${a.goal}`}`}
            >
              <View style={[styles.mark, at ? styles.markOn : undefined]}>
                <Icon name={at ? 'check' : 'medal'} size={18} color={at ? colors.white : colors.text3} />
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <Text variant="smStrong">{a.title}</Text>
                <Text variant="xs" color={colors.text2}>
                  {a.how}
                </Text>
                {!at && a.goal > 1 ? <ProgressBar value={(done / a.goal) * 100} style={{ marginTop: 3 }} /> : null}
              </View>
              <Text variant="xs" color={colors.text2}>
                {at
                  ? new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
                  : a.goal > 1
                    ? `${done}/${a.goal}`
                    : ''}
              </Text>
            </View>
          );
        })}
      </Card>

      <View style={{ gap: spacing.sm }}>
        <Text variant="eyebrow" color={colors.text3} accessibilityRole="header">
          Ranks
        </Text>
        {RANKS.map((r, i) => (
          <View key={r.name} style={styles.rank}>
            <Text variant={i + 1 === rank.level ? 'smStrong' : 'sm'} color={i < rank.level ? colors.text : colors.text2} style={{ flex: 1 }}>
              {r.name}
              {i + 1 === rank.level ? ' (you)' : ''}
            </Text>
            <Text variant="sm" color={colors.text2}>
              {r.from.toLocaleString('en')}
            </Text>
          </View>
        ))}
      </View>

      <Text variant="xs" color={colors.text2} center>
        {transportKind() === 'mock' ? 'The demo counts nothing. ' : ''}Counted and kept on this phone only.
      </Text>
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  numbers: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  number: {
    flexGrow: 1,
    flexBasis: '40%',
    gap: 2,
    padding: spacing.lg,
    borderRadius: radii.md,
    backgroundColor: colors.surface2,
  },
  list: { gap: 0, paddingVertical: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  mark: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface2,
  },
  markOn: { backgroundColor: colors.black },
  rank: { flexDirection: 'row', alignItems: 'center', minHeight: 32 },
}));
