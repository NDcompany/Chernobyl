/**
 * The person using the app: their picture, else their initials, else a plain
 * mark. Always on a dark header. Both also show on the paired computer (ADR-029).
 */
import { Image, View } from 'react-native';
import { colors } from '@/theme/tokens';
import { useAppStore } from '@/store/appStore';
import { initials } from '@/utils/format';
import { Text } from '@/ui/primitives';
import { Icon } from '@/ui/icons';

export function Avatar({ size }: { size: number }) {
  const { name, photo } = useAppStore((s) => s.user);
  const letters = initials(name);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.45)',
        backgroundColor: 'rgba(255,255,255,0.08)',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      {photo ? (
        <Image source={{ uri: photo }} style={{ width: size, height: size }} accessibilityIgnoresInvertColors />
      ) : letters ? (
        <Text variant={size > 40 ? 'h3' : 'xs'} color={colors.onPanel} style={{ fontWeight: '700' }}>
          {letters}
        </Text>
      ) : (
        <Icon name="person" size={size * 0.5} color={colors.onPanel} />
      )}
    </View>
  );
}
