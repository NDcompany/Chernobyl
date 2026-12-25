/**
 * Profile & settings hub — dark identity header, settings entries and a
 * sign-out that requires confirmation.
 */
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect, useRouter, type Href } from 'expo-router';
import Constants from 'expo-constants';
import { colors, spacing, TAB_BAR_HEIGHT, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore } from '@/store/appStore';
import { useSnapshot } from '@/data/state';
import { Button, Text } from '@/ui/primitives';
import { Screen, Card, LightStatusBar } from '@/ui/surface';
import { DetailRow } from '@/ui/lists';
import { BlackShape } from '@/ui/graphics';
import { Icon } from '@/ui/icons';
import { Avatar } from '@/ui/avatar';
import { RankCard } from '@/ui/rank';
import { computers } from '@/data/selectors';
import { computerName } from '@/ui/computers';
import { transportKind } from '@/data/transport';
import type { ThemeChoice } from '@/theme/scheme';

interface Entry {
  key: string;
  /** its own screen; the others are sections of settings */
  href?: Href;
  label: string;
  caption: string;
}

const THEME_LABEL: Record<ThemeChoice, string> = { system: 'Same as the phone', light: 'Light', dark: 'Dark' };

export default function ProfileScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  const user = useAppStore((s) => s.user);
  const settings = useAppStore((s) => s.settings);
  const mine = useAppStore((s) => s.computers);
  const links = useAppStore((s) => s.links);
  const stats = useAppStore((s) => s.stats);
  const signOut = useAppStore((s) => s.signOut);
  const snapshot = useSnapshot();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  if (!authed) return <Redirect href="/sign-in" />;

  // the demo's are made up
  const pcs = mine.length ? mine.map((c) => computerName(c)) : computers(snapshot).map((h) => h.name);
  const agents = new Set(snapshot.agents.map((a) => a.kind)).size;
  const demo = transportKind() === 'mock';
  const up = demo ? pcs.length : mine.filter((c) => links[c.id]?.connection === 'connected').length;

  const entries: Entry[] = [
    {
      key: 'hosts',
      label: 'Your computers',
      caption:
        pcs.length === 1
          ? pcs[0]
          : pcs.length > 1
            ? `${up} of ${pcs.length} connected`
            : 'None yet',
    },
    { key: 'accounts', href: '/accounts', label: 'Accounts and limits', caption: '' },
    { key: 'agents', label: 'Agents', caption: agents === 1 ? '1 agent' : `${agents} agents` },
    { key: 'notifications', label: 'Notifications', caption: settings.push ? 'On' : 'Off' },
    { key: 'appearance', label: 'Appearance', caption: THEME_LABEL[settings.theme] },
    { key: 'security', label: 'Security', caption: '' },
    { key: 'audit', label: 'Approval history', caption: '' },
    ...(demo ? [] : [{ key: 'advanced', label: 'Connection details', caption: '' }]),
  ];

  const leaveDemo = () => {
    signOut();
    router.replace('/sign-in');
  };

  const header = (
    <View style={styles.headerBlock}>
      <View style={[styles.headerContent, { paddingTop: insets.top + spacing.md }]}>
        <Pressable
          onPress={() => router.push('/settings/you')}
          focusable
          accessible
          accessibilityRole="button"
          accessibilityLabel={user.name ? `${user.name}, change your name and picture` : 'Add your name and picture'}
          style={({ pressed }) => [styles.identity, pressed && { opacity: 0.7 }]}
        >
          <Avatar size={54} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="h3" color={colors.onPanel} numberOfLines={1}>
              {user.name || 'Add your name'}
            </Text>
            <Text variant="xs" color={colors.onPanel2}>
              You and this phone
            </Text>
          </View>
          <Icon name="chevron-right" size={18} color={colors.onPanel} />
        </Pressable>
      </View>
      <View style={styles.headerWave}>
        <BlackShape variant="detail" />
      </View>
    </View>
  );

  return (
    <Screen safeTop={false} header={header} bottomInset={TAB_BAR_HEIGHT}>
      <LightStatusBar />
      {demo ? null : <RankCard stats={stats} onPress={() => router.push('/achievements')} />}
      <Card style={{ gap: 0, paddingVertical: spacing.xs }}>
        {entries.map((e, i) => (
          <View key={e.key} style={i < entries.length - 1 ? styles.divider : undefined}>
            <DetailRow
              label={e.label}
              value={e.caption}
              onPress={() => router.push(e.href ?? `/settings/${e.key}`)}
            />
          </View>
        ))}
      </Card>

      {/* a real computer is disconnected under Your computers: there is no account to sign out of */}
      {demo ? <Button label="Leave the demo" variant="secondary" icon="logout" onPress={leaveDemo} /> : null}

      <Text variant="xs" color={colors.text3} center>
        CHERNOBYL {Constants.expoConfig?.version ?? ''}
        {demo ? '\nDemo: everything here is made up.' : ''}
      </Text>
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  headerBlock: { backgroundColor: colors.white },
  headerContent: { backgroundColor: colors.panel, paddingBottom: spacing.xs },
  headerWave: { height: 26, overflow: 'hidden', backgroundColor: colors.white },
  identity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.sm,
  },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
}));
