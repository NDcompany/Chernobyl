/**
 * Entry screen — black flowing shape carries the wordmark. There are no
 * accounts (ADR-002, C14): identity is the per-device pairing credential.
 * "Pair with a host" is the real path; "Explore the demo" enters Simulation
 * (ADR-009). `signIn()` only records that the user is past this screen.
 */
import { useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect, useRouter } from 'expo-router';
import { colors, radii, spacing, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore } from '@/store/appStore';
import { Button, Text } from '@/ui/primitives';
import { LightStatusBar } from '@/ui/surface';
import { BlackShape, Wordmark } from '@/ui/graphics';

export default function SignInScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  const signIn = useAppStore((s) => s.signIn);
  const saved = useAppStore((s) => s.user.name);
  const updateUser = useAppStore((s) => s.updateUser);
  const [name, setName] = useState(saved);
  const router = useRouter();
  const insets = useSafeAreaInsets();

  if (authed) return <Redirect href="/" />;

  const explore = () => {
    updateUser({ name: name.trim() });
    signIn();
    router.replace('/');
    useAppStore.getState().addToast('This is the demo', 'default', {
      detail: 'Everything you see is made up.',
      icon: 'eye',
      action: { label: 'Connect', run: () => router.push('/connect-host') },
    });
  };
  const pair = () => {
    updateUser({ name: name.trim() });
    signIn();
    router.replace('/');
    router.push('/connect-host');
  };

  return (
    <View style={styles.root}>
      <LightStatusBar />
      <View style={[styles.hero, { height: 240 + insets.top }]}>
        <BlackShape variant="signin" />
        <View style={[styles.heroContent, { paddingTop: insets.top + 52 }]}>
          <Wordmark size={24} color={colors.onPanel} />
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={{ gap: spacing.sm }}>
          <Text variant="h1" accessibilityRole="header">
            Welcome
          </Text>
          <Text variant="body" color={colors.text2}>
            Use the AI agents on your computer from your phone, wherever you are.
          </Text>
        </View>

        <View style={{ gap: 6, marginTop: spacing.lg }}>
          <Text variant="smStrong">What should we call you? (optional)</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Your name"
            placeholderTextColor={colors.text3}
            autoComplete="name"
            maxLength={40}
            accessibilityLabel="Your name, optional"
            style={styles.input}
          />
        </View>

        <View style={{ gap: spacing.md, marginTop: spacing.lg }}>
          <Button label="Connect your computer" onPress={pair} icon="arrow-right" />
          <Button
            label="Try the demo"
            variant="secondary"
            onPress={explore}
          />
        </View>

        <View style={styles.note}>
          <Text variant="xs" color={colors.text2} center>
            No account needed. You scan one code on your computer, once. The demo shows made-up
            data only.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.white },
  hero: {
    overflow: 'hidden',
    backgroundColor: colors.white,
  },
  heroContent: { alignItems: 'center' },
  body: {
    flexGrow: 1,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.huge,
    gap: spacing.sm,
  },
  input: {
    minHeight: 50,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    paddingHorizontal: 14,
    fontSize: 15,
    color: colors.text,
  },
  note: { marginTop: 'auto', paddingTop: spacing.huge },
}));
