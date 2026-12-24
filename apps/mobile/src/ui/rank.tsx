/** The person's rank: a medal, the name and the way to the next one. */
import { StyleSheet, View } from 'react-native';
import { colors, spacing, themed } from '@/theme/tokens';
import { ACHIEVEMENTS, rankOf, type Stats } from '@/utils/achievements';
import { ProgressBar, Text } from '@/ui/primitives';
import { Card } from '@/ui/surface';
import { Icon } from '@/ui/icons';

export function RankCard({ stats, onPress }: { stats: Stats; onPress?: () => void }) {
  const rank = rankOf(stats);
  const earned = Object.keys(stats.earned).length;
  const next = rank.next
    ? `${rank.next.missing.toLocaleString('en')} points to ${rank.next.name}`
    : 'The highest rank there is';
  return (
    <Card
      onPress={onPress}
      accessibilityLabel={`Rank: ${rank.name}. ${rank.points} points. ${next}. ${earned} of ${ACHIEVEMENTS.length} achievements`}
      style={styles.card}
    >
      <View style={styles.row}>
        <View style={styles.medal}>
          <Icon name="medal" size={24} color={colors.white} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="h3">{rank.name}</Text>
          <Text variant="xs" color={colors.text2}>
            {`${rank.points.toLocaleString('en')} points · ${earned} of ${ACHIEVEMENTS.length} achievements`}
          </Text>
        </View>
        {onPress ? <Icon name="chevron-right" size={18} color={colors.text3} /> : null}
      </View>
      <ProgressBar value={rank.progress} label="Way to the next rank" />
      <Text variant="xs" color={colors.text2}>
        {next}
      </Text>
    </Card>
  );
}

const styles = themed(() => StyleSheet.create({
  card: { gap: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  medal: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.black,
  },
}));
