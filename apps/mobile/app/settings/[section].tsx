/**
 * Settings detail — one route, one section each: name and picture, computers,
 * agents, notifications, appearance, security, approval history, connection details.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Image, Keyboard, Platform, Pressable, StyleSheet, Switch, TextInput, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { colors, radii, spacing, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore, type KnownComputer } from '@/store/appStore';
import { useSnapshot } from '@/data/state';
import { showComputer } from '@/data/links';
import { readAudit } from '@/platform/storage';
import { clearHostToken, clearPairing, readHostToken, readPairing } from '@/platform/secure';
import { parsePairingPayload, type PairingCredential } from '@chernobyl/e2e';
import { did } from '@/data/achievements';
import { theComputer } from '@/data/computer';
import { phoneModel, useProfileShared } from '@/data/profile';
import { outcomeWord } from '@/utils/alerts';
import { agentKindLabel, hostBadge, linkBadge, platformName, relativeTime, wrapPath } from '@/utils/format';
import { useNow } from '@/hooks/useReducedMotion';
import { Badge, Button, DemoTag, Text } from '@/ui/primitives';
import { Screen, PageHeader, Card, ConfirmModal, EmptyState } from '@/ui/surface';
import { Icon } from '@/ui/icons';
import { computerName, useWhichComputer } from '@/ui/computers';
import { computers } from '@/data/selectors';
import { pickPhoto, removePhoto } from '@/platform/photo';
import type { ThemeChoice } from '@/theme/scheme';

const TITLES: Record<string, string> = {
  you: 'You and this phone',
  hosts: 'Your computers',
  agents: 'Agents',
  notifications: 'Notifications',
  appearance: 'Appearance',
  security: 'Security',
  audit: 'Approval history',
  advanced: 'Connection details',
};

const THEMES: { key: ThemeChoice; label: string; caption?: string }[] = [
  { key: 'system', label: 'Same as the phone', caption: 'Light or dark, whatever the phone uses' },
  { key: 'light', label: 'Light' },
  { key: 'dark', label: 'Dark' },
];

function ToggleRow({
  label,
  caption,
  value,
  onValueChange,
  disabled = false,
}: {
  label: string;
  caption?: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.toggleRow}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong" color={disabled ? colors.text3 : colors.text}>
          {label}
        </Text>
        {caption ? (
          <Text variant="xs" color={colors.text2}>
            {caption}
          </Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ false: colors.border, true: colors.switchOn }}
        thumbColor={colors.onPanel}
        ios_backgroundColor={colors.border}
        accessibilityLabel={label}
      />
    </View>
  );
}

function SectionCard({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <Card style={[{ gap: 0, paddingVertical: spacing.xs }, style]}>{children}</Card>
  );
}

export default function SettingsSectionScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  const { section } = useLocalSearchParams<{ section: string }>();
  const key = String(section);
  const router = useRouter();
  const snapshot = useSnapshot();
  const now = useNow(30_000);

  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const toggleIntegration = useAppStore((s) => s.toggleIntegration);
  const user = useAppStore((s) => s.user);
  const updateUser = useAppStore((s) => s.updateUser);
  const shared = useProfileShared();
  const deviceName = useAppStore((s) => s.deviceName);
  const [hasToken, setHasToken] = useState<boolean | null>(null);
  // of the computer on screen
  const shownId = useAppStore((s) => s.shown);
  const mine = useAppStore((s) => s.computers);
  const glances = useAppStore((s) => s.links);
  const which = useWhichComputer();
  const [pairedCredential, setPairedCredential] = useState<PairingCredential | null>(null);
  const [audit] = useState(() => readAudit(50));
  const [forget, setForget] = useState<KnownComputer | null>(null);
  const [nameBefore, setNameBefore] = useState('');

  useEffect(() => {
    if (!shownId) return;
    void readHostToken(shownId).then((t) => setHasToken(!!t));
    void readPairing(shownId).then((json) => {
      try {
        setPairedCredential(json ? parsePairingPayload(json) : null);
      } catch {
        setPairedCredential(null); // damaged: the computer reads as not allowed
      }
    });
  }, [shownId]);

  // Android hides the keyboard without leaving the field, and the name is saved on leaving it
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidHide', () => Keyboard.dismiss());
    return () => sub.remove();
  }, []);

  if (!authed) return <Redirect href="/sign-in" />;

  /** one message for what was just changed; both set earns an achievement */
  const introduced = (message: string, icon: 'person' | 'camera') => {
    const { user: me, addToast } = useAppStore.getState();
    addToast(message, 'success', { icon });
    if (me.name && me.photo) did({ type: 'introduced' });
  };

  const title = TITLES[key] ?? 'Settings';
  const known = key in TITLES;

  // Local deletion (PRD Phase 9): drop the computer's key and token from the keystore and
  // rebuild the connections; without any computer left that is the demo.
  const disconnect = (c: KnownComputer) => {
    setForget(null);
    void clearPairing(c.id).then(() => {
      const store = useAppStore.getState();
      store.removeComputer(c.id);
      store.bumpTransport();
      setPairedCredential(null);
      setHasToken(false);
      store.addToast(`Disconnected from ${computerName(c)}`, 'success', {
        detail: store.computers.length > 1 ? 'This phone can no longer reach it.' : 'What you see now is the demo, until you connect a computer again.',
        icon: 'logout',
      });
    });
  };

  let body: ReactNode = null;

  if (key === 'you') {
    const choose = () =>
      void pickPhoto(user.photo)
        .then((photo) => {
          if (!photo) return;
          updateUser({ photo });
          introduced(user.photo ? 'Picture changed' : 'Picture added', 'camera');
        })
        .catch(() => useAppStore.getState().addToast('That picture could not be opened', 'error'));
    body = (
      <>
        <View style={{ gap: 6 }}>
          <Text variant="smStrong">What should we call you?</Text>
          <TextInput
            value={user.name}
            onChangeText={(name) => updateUser({ name })}
            onFocus={() => setNameBefore(user.name)}
            onBlur={() => {
              const name = user.name.trim();
              updateUser({ name });
              if (name && name !== nameBefore) introduced(`Hello, ${name}`, 'person');
            }}
            placeholder="Your name"
            placeholderTextColor={colors.text3}
            autoComplete="name"
            maxLength={40}
            accessibilityLabel="Your name"
            style={styles.input}
          />
        </View>
        {user.photo ? (
          <Image source={{ uri: user.photo }} style={styles.photo} accessibilityLabel="Your picture" />
        ) : null}
        <Button
          label={user.photo ? 'Change the picture' : 'Add a picture'}
          icon="camera"
          variant="secondary"
          onPress={choose}
        />
        {user.photo ? (
          <Button
            label="Remove the picture"
            variant="ghost"
            onPress={() => {
              removePhoto(user.photo);
              updateUser({ photo: undefined });
              useAppStore.getState().addToast('Picture removed', 'default', { icon: 'camera' });
            }}
          />
        ) : null}
        <Text variant="xs" color={colors.text2} center>
          {shared
            ? `They also show in CHERNOBYL on ${mine.length > 1 ? 'your computers' : theComputer()} and on your other phones, and go nowhere else.`
            : 'Both stay on this phone.'}
        </Text>
        <View style={{ gap: 6 }}>
          <Text variant="smStrong">What is this phone called?</Text>
          <TextInput
            value={deviceName}
            onChangeText={(name) => useAppStore.setState({ deviceName: name })}
            onBlur={() => useAppStore.setState({ deviceName: deviceName.replace(/\s+/g, ' ').trim() })}
            placeholder={phoneModel()}
            placeholderTextColor={colors.text3}
            maxLength={40}
            accessibilityLabel="The name of this phone"
            style={styles.input}
          />
          <Text variant="xs" color={colors.text2}>
            Your computer shows it in its list of phones.
          </Text>
        </View>
      </>
    );
  }

  if (key === 'hosts') {
    // the demo has no pairing: its made-up computers, or none
    const demo = mine.length ? [] : computers(snapshot);
    const rowText = (name: string, caption: string | undefined, tag = false) => (
      <View style={{ flex: 1, gap: 2 }}>
        <View style={styles.badgeRow}>
          <Text variant="bodyStrong">{name}</Text>
          {/* ADR-009: mock transport, or demo data served by a real companion */}
          {tag ? <DemoTag /> : null}
        </View>
        {caption ? (
          <Text variant="xs" color={colors.text2}>
            {caption}
          </Text>
        ) : null}
      </View>
    );
    body = (
      <>
        <Text variant="sm" color={colors.text2}>
          {mine.length > 1
            ? 'The app shows one at a time. The others stay connected and still tell you when they need you.'
            : 'Your agents run there. This phone shows them and sends your answers.'}
        </Text>
        {mine.length === 0 && demo.length === 0 ? (
          <EmptyState
            icon="link"
            title="No computer yet"
            caption="Add one to see the agents on it."
            actionLabel="Add a computer"
            onAction={() => router.push('/connect-host')}
          />
        ) : null}
        {demo.length ? (
          <SectionCard>
            {demo.map((h, i) => (
              <View key={h.name} style={[styles.hostRow, i < demo.length - 1 && styles.divider]}>
                {rowText(
                  h.name,
                  h.status === 'connected' ? platformName(h.platform) : `${platformName(h.platform)} · seen ${relativeTime(h.lastSeenAt, now)}`,
                  true,
                )}
                <Badge {...hostBadge(h.status, true)} />
              </View>
            ))}
          </SectionCard>
        ) : null}
        {mine.map((c) => {
          const g = glances[c.id];
          return (
            <SectionCard key={c.id}>
              <View style={styles.hostRow}>
                {rowText(
                  computerName(c),
                  [g?.platform && platformName(g.platform), mine.length > 1 && c.id === shownId && 'On screen now'].filter(Boolean).join(' · '),
                )}
                <Badge {...linkBadge(g?.connection)} />
              </View>
              <View style={styles.hostActions}>
                {c.id === shownId ? null : (
                  <Button
                    label="Show"
                    size="sm"
                    fullWidth={false}
                    onPress={() => showComputer(c.id)}
                    accessibilityLabel={`Show ${computerName(c)}`}
                  />
                )}
                {g?.connection === 'denied' ? (
                  <Button
                    label="Scan a new code"
                    size="sm"
                    fullWidth={false}
                    variant="secondary"
                    onPress={() => router.push('/connect-host')}
                  />
                ) : null}
                <Button
                  label="Disconnect"
                  size="sm"
                  fullWidth={false}
                  variant="secondary"
                  onPress={() => setForget(c)}
                  accessibilityLabel={`Disconnect ${computerName(c)}`}
                />
              </View>
            </SectionCard>
          );
        })}
        {mine.length || demo.length ? (
          <Button
            label={mine.length ? 'Add another computer' : 'Add a computer'}
            icon="plus"
            variant="secondary"
            onPress={() => router.push('/connect-host')}
          />
        ) : null}
        <Text variant="xs" color={colors.text2} center>
          {mine.length
            ? 'Everything between this phone and your computers is encrypted.'
            : 'Demo: these computers are made up and nothing is connected.'}
        </Text>
      </>
    );
  }

  if (key === 'agents') {
    // the ones that are there: a switch for an agent the computer lacks does nothing
    const kinds = [...new Set(snapshot.agents.map((a) => a.kind))];
    body = (
      <>
        <Text variant="sm" color={colors.text2}>
          Choose which agents you can start a new task with. Their sessions are always shown.
        </Text>
        {kinds.length === 0 ? (
          <EmptyState icon="bot" title="No agents yet" caption="Add a computer and its agents appear here." />
        ) : (
          <SectionCard>
            {kinds.map((kind, i) => (
              <View key={kind} style={i < kinds.length - 1 ? styles.divider : undefined}>
                <ToggleRow
                  label={agentKindLabel(kind)}
                  value={settings.integrations[kind] ?? true}
                  onValueChange={() => toggleIntegration(kind)}
                />
              </View>
            ))}
          </SectionCard>
        )}
      </>
    );
  }

  if (key === 'notifications') {
    body = (
      <>
        <Text variant="sm" color={colors.text2}>
          The phone tells you when an agent needs you or has finished.
        </Text>
        <SectionCard>
          <ToggleRow
            label="Notifications"
            caption={Platform.OS === 'web' ? 'Not in the browser preview' : undefined}
            value={settings.push}
            onValueChange={(v) => updateSettings({ push: v })}
            disabled={Platform.OS === 'web'}
          />
          <View style={styles.divider} />
          <ToggleRow
            label="An agent needs you"
            caption="It asks for permission or has a question"
            value={settings.approvalAlerts}
            onValueChange={(v) => updateSettings({ approvalAlerts: v })}
            disabled={!settings.push}
          />
          <View style={styles.divider} />
          <ToggleRow
            label="An agent has finished"
            caption="With the computer’s name, so you know where"
            value={settings.sessionAlerts}
            onValueChange={(v) => updateSettings({ sessionAlerts: v })}
            disabled={!settings.push}
          />
        </SectionCard>
        <Text variant="xs" color={colors.text2} center>
          {Platform.OS === 'android'
            ? 'Alerts keep coming while the “Background connection” notification is shown. They stop when the computer is off or offline, when you swipe the app away, or after you restart the phone, until you open the app again.'
            : 'Alerts appear only while the app is open.'}
        </Text>
      </>
    );
  }

  if (key === 'appearance') {
    body = (
      <>
      {shared ? (
        <Text variant="sm" color={colors.text2}>
          Light and Dark also change CHERNOBYL on {theComputer()}.
        </Text>
      ) : null}
      <SectionCard>
        {THEMES.map((t, i) => {
          const on = settings.theme === t.key;
          return (
            <Pressable
              key={t.key}
              onPress={() => updateSettings({ theme: t.key })}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={t.label}
              style={({ pressed }) => [
                styles.toggleRow,
                i < THEMES.length - 1 && styles.divider,
                pressed && { opacity: 0.6 },
              ]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="bodyStrong">{t.label}</Text>
                {t.caption ? (
                  <Text variant="xs" color={colors.text2}>
                    {t.caption}
                  </Text>
                ) : null}
              </View>
              {on ? <Icon name="check" size={18} color={colors.black} /> : null}
            </Pressable>
          );
        })}
      </SectionCard>
      <SectionCard>
        <ToggleRow
          label="Reduce motion"
          caption={settings.reduceMotion === 'on' ? 'Animations are off' : 'Same as the phone'}
          value={settings.reduceMotion === 'on'}
          onValueChange={(v) => updateSettings({ reduceMotion: v ? 'on' : 'system' })}
        />
      </SectionCard>
      </>
    );
  }

  if (key === 'security') {
    body = (
      <>
        <SectionCard>
          {(
            [
              [
                'Connection',
                mine.length
                  ? 'Encrypted. Only this phone and the computer can read it.'
                  : 'No computer is connected. The demo sends nothing.',
              ],
              ['This phone’s key', 'In the phone’s secure storage.'],
              ['Account', 'None. There is nothing to sign up for.'],
            ] as const
          ).map(([label, value], i) => (
            <View key={label} style={[styles.fact, i < 2 && styles.divider]}>
              <Text variant="bodyStrong">{label}</Text>
              <Text variant="sm" color={colors.text2}>
                {value}
              </Text>
            </View>
          ))}
        </SectionCard>
        <Text variant="sm" color={colors.text2}>
          Lost this phone? On the computer, open CHERNOBYL and press Remove next to the phone. It can no longer
          connect.
        </Text>
      </>
    );
  }

  if (key === 'advanced') {
    body = (
      <>
        {pairedCredential ? (
          <Card style={{ gap: spacing.sm }}>
            <Text variant="xs" color={colors.text2}>
              Useful when you ask for help. This phone tries the addresses from the top.
            </Text>
            {pairedCredential.endpoints.map((ep) => (
              <Text key={ep} variant="mono" color={colors.text2} numberOfLines={1} selectable>
                {ep}
              </Text>
            ))}
            <Text variant="mono" color={colors.text3} numberOfLines={1} selectable>
              Phone ID {pairedCredential.deviceId}
            </Text>
          </Card>
        ) : (
          <EmptyState icon="link" title="Nothing to show" caption="Connect a computer to see how this phone reaches it." />
        )}
        {hasToken ? (
          <Button
            label="Remove the saved access key"
            variant="secondary"
            onPress={() => {
              void clearHostToken(shownId ?? '').then(() => {
                setHasToken(false);
                useAppStore.getState().addToast('Access key removed', 'success');
              });
            }}
          />
        ) : null}
      </>
    );
  }

  if (key === 'audit') {
    body = (
      <>
        <Text variant="sm" color={colors.text2}>
          Your answers from this phone, newest first.
        </Text>
        {audit.length === 0 ? (
          <EmptyState
            icon="clock"
            title="No answers yet"
            caption="Allow or deny a request and it appears here."
          />
        ) : (
          <SectionCard>
            {audit.map((row, i) => (
              <View key={row.id} style={i < audit.length - 1 ? styles.divider : undefined}>
                <View style={styles.auditRow}>
                  <View style={{ flex: 1, gap: 3 }}>
                    <View style={styles.auditHead}>
                      <Text
                        variant="smStrong"
                        color={
                          outcomeWord(row.decision) === 'Allowed'
                            ? colors.success
                            : outcomeWord(row.decision) === 'Denied'
                              ? colors.error
                              : colors.text2
                        }
                      >
                        {outcomeWord(row.decision)}
                      </Text>
                      <Text variant="xs" color={colors.text2}>
                        {row.agent} · {row.risk} risk
                      </Text>
                    </View>
                    <Text variant="mono" color={colors.text2} numberOfLines={2}>
                      {wrapPath(row.command)}
                    </Text>
                  </View>
                  <Text variant="xs" color={colors.text2}>
                    {relativeTime(row.ts, now)}
                  </Text>
                </View>
              </View>
            ))}
          </SectionCard>
        )}
        <Text variant="xs" color={colors.text2} center>
          Kept on this phone only.
        </Text>
      </>
    );
  }

  return (
    <Screen header={<PageHeader title={title} subtitle={key === 'advanced' || key === 'agents' ? which : undefined} />}>
      {!known ? (
        <EmptyState
          icon="sliders"
          title="Unknown section"
          caption="That settings section does not exist."
          actionLabel="Back"
          onAction={() => router.back()}
        />
      ) : (
        body
      )}

      <ConfirmModal
        visible={forget !== null}
        title={`Disconnect ${forget ? computerName(forget) : ''}?`}
        message="This phone forgets it. To connect again, scan a new code on it."
        note="Work that is already running on the computer goes on."
        confirmLabel="Disconnect"
        onConfirm={() => forget && disconnect(forget)}
        onCancel={() => setForget(null)}
      />
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  hostRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  hostActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingBottom: spacing.md },
  auditRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  fact: { gap: 2, paddingVertical: spacing.md },
  auditHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  input: {
    minHeight: 50,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    backgroundColor: colors.white,
    paddingHorizontal: 14,
    fontSize: 15,
    color: colors.text,
  },
  photo: { width: 120, height: 120, borderRadius: 60, alignSelf: 'center' },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
}));
