/**
 * Settings detail — one route, six sections: hosts, integrations,
 * notifications, appearance, security and the local audit trail.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, Switch, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import type { AgentKind } from '@chernobyl/protocol';
import { colors, radii, spacing } from '@/theme/tokens';
import { useAppStore } from '@/store/appStore';
import { useSnapshot } from '@/data/state';
import { transportKind } from '@/data/transport';
import { readAudit } from '@/platform/storage';
import { clearHostToken, clearPairing, readHostToken, readPairing } from '@/platform/secure';
import { parsePairingPayload, type PairingCredential } from '@chernobyl/e2e';
import {
  agentKindLabel,
  hostStatusLabel,
  hostTone,
  relativeTime,
  transportStatusLabel,
  transportTone,
} from '@/utils/format';
import { useNow } from '@/hooks/useReducedMotion';
import { Button, SimulatedTag, StatusDot, Text } from '@/ui/primitives';
import { Screen, PageHeader, Card, ConfirmModal, EmptyState } from '@/ui/surface';
import { DetailRow } from '@/ui/lists';
import { Icon } from '@/ui/icons';

const TITLES: Record<string, string> = {
  hosts: 'Your computer',
  integrations: 'Agent integrations',
  notifications: 'Notification settings',
  appearance: 'Appearance',
  security: 'Security & device',
  audit: 'Audit history',
};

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
          <Text variant="xs" color={colors.text3}>
            {caption}
          </Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ false: colors.border, true: colors.black }}
        thumbColor={colors.white}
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
  const authed = useAppStore((s) => s.authed);
  const { section } = useLocalSearchParams<{ section: string }>();
  const key = String(section);
  const router = useRouter();
  const snapshot = useSnapshot();
  const now = useNow(30_000);

  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const toggleIntegration = useAppStore((s) => s.toggleIntegration);
  const connection = useAppStore((s) => s.connection);
  const [hasToken, setHasToken] = useState<boolean | null>(null);
  const [pairedCredential, setPairedCredential] = useState<PairingCredential | null | undefined>(undefined);
  // paired device id (from the stored pairing), null = not paired, undefined = loading
  const [pairedDevice, setPairedDevice] = useState<string | null | undefined>(undefined);
  const [audit] = useState(() => readAudit(50));
  const [confirmUnpair, setConfirmUnpair] = useState(false);

  useEffect(() => {
    void readHostToken().then((t) => setHasToken(!!t));
    void readPairing().then((json) => {
      try {
        if (json) {
          const cred = parsePairingPayload(json);
          setPairedCredential(cred);
          setPairedDevice(cred.deviceId);
        } else {
          setPairedCredential(null);
          setPairedDevice(null);
        }
      } catch {
        setPairedCredential(null);
        setPairedDevice(null); // corrupt payload: TransportProvider already surfaced it
      }
    });
  }, []);

  if (!authed) return <Redirect href="/sign-in" />;

  const title = TITLES[key] ?? 'Settings';
  const known = key in TITLES;

  // Local deletion (PRD Phase 9): drop the pairing key and token from the
  // keystore and rebuild the transport, which falls back to Simulation.
  const unpair = () => {
    setConfirmUnpair(false);
    void Promise.all([clearPairing(), clearHostToken()]).then(() => {
      setPairedCredential(null);
      setPairedDevice(null);
      setHasToken(false);
      useAppStore.getState().bumpTransport();
      useAppStore.getState().addToast('Disconnected. This phone can no longer reach the computer', 'success');
    });
  };

  let body: ReactNode = null;

  if (key === 'hosts') {
    const isMock = transportKind() === 'mock';
    const hasHosts = Boolean(pairedCredential) || snapshot.hosts.length > 0;
    body = (
      <>
        <Text variant="sm" color={colors.text2}>
          Your agents run on your computer. This phone shows them and sends your answers.
        </Text>
        {!hasHosts ? (
          <EmptyState
            icon="link"
            title="No computer yet"
            caption="Connect your computer to see the agents on it."
            actionLabel="Connect your computer"
            onAction={() => router.push('/connect-host')}
          />
        ) : (
          <SectionCard>
            {pairedCredential ? (
              <View style={snapshot.hosts.length > 0 ? styles.divider : undefined}>
                <View style={styles.hostRow}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={styles.badgeRow}>
                      <Text variant="bodyStrong">Connected computer</Text>
                      <View style={styles.realBadge}>
                        <Text variant="xs" color={colors.white} style={{ fontWeight: '700' }}>
                          Real
                        </Text>
                      </View>
                    </View>
                    <Text variant="mono" color={colors.text2} numberOfLines={1}>
                      Computer: {pairedCredential.host}
                    </Text>
                    <Text variant="mono" color={colors.text3} numberOfLines={1}>
                      This phone: {pairedCredential.deviceId}
                    </Text>
                    <View style={{ marginTop: 2, gap: 2 }}>
                      <Text variant="xs" color={colors.text3} style={{ fontWeight: '600' }}>
                        Addresses ({pairedCredential.endpoints.length}):
                      </Text>
                      {pairedCredential.endpoints.map((ep, idx) => (
                        <Text
                          key={ep}
                          variant="mono"
                          color={idx === 0 ? colors.text : colors.text3}
                          numberOfLines={1}
                        >
                          {idx === 0 ? `• ${ep} (tried first)` : `• ${ep}`}
                        </Text>
                      ))}
                    </View>
                  </View>
                  <StatusDot
                    tone={transportTone(connection)}
                    label={transportStatusLabel(connection)}
                  />
                </View>
              </View>
            ) : null}

            {snapshot.hosts.map((h, i) => (
              <View key={h.id} style={i < snapshot.hosts.length - 1 ? styles.divider : undefined}>
                <View style={styles.hostRow}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={styles.badgeRow}>
                      <Text variant="bodyStrong">{h.name}</Text>
                      {/* ADR-009: mock transport, or demo data served by a real companion */}
                      {isMock || h.simulated ? <SimulatedTag /> : null}
                    </View>
                    <Text variant="mono" color={colors.text3} numberOfLines={1}>
                      {h.address}
                    </Text>
                    <Text variant="xs" color={colors.text3}>
                      {h.platform} · seen {relativeTime(h.lastSeenAt, now)}
                    </Text>
                  </View>
                  <StatusDot tone={hostTone(h.status)} label={hostStatusLabel(h.status)} />
                </View>
              </View>
            ))}
          </SectionCard>
        )}
        <Button label="Connect your computer" icon="plus" variant="secondary" onPress={() => router.push('/connect-host')} />
        <Text variant="xs" color={colors.text3} center>
          {pairedCredential
            ? `Everything between this phone and your computer is encrypted.${
                snapshot.hosts.some((h) => h.simulated)
                  ? ' Entries marked Simulated are demo data.'
                  : ''
              }`
            : 'Demo: these computers are made up and nothing is connected.'}
        </Text>
      </>
    );
  }

  if (key === 'integrations') {
    const kinds = Object.keys(settings.integrations) as AgentKind[];
    body = (
      <>
        <Text variant="sm" color={colors.text2}>
          Enabled integrations can be picked when you start a new task.
        </Text>
        <SectionCard>
          {kinds.map((kind, i) => (
            <View key={kind} style={i < kinds.length - 1 ? styles.divider : undefined}>
              <ToggleRow
                label={agentKindLabel(kind)}
                caption={`kind: ${kind}`}
                value={settings.integrations[kind]}
                onValueChange={() => toggleIntegration(kind)}
              />
            </View>
          ))}
        </SectionCard>
      </>
    );
  }

  if (key === 'notifications') {
    body = (
      <>
        <Text variant="sm" color={colors.text2}>
          Local notifications for approvals and finished sessions.
        </Text>
        <SectionCard>
          <ToggleRow
            label="Push notifications"
            caption={Platform.OS === 'web' ? 'Unavailable in the browser preview' : 'Device-level alerts'}
            value={settings.push}
            onValueChange={(v) => updateSettings({ push: v })}
            disabled={Platform.OS === 'web'}
          />
          <View style={styles.divider} />
          <ToggleRow
            label="Approval alerts"
            caption="When an agent requests permission"
            value={settings.approvalAlerts}
            onValueChange={(v) => updateSettings({ approvalAlerts: v })}
            disabled={!settings.push}
          />
          <View style={styles.divider} />
          <ToggleRow
            label="Session finished"
            caption="When a task completes"
            value={settings.sessionAlerts}
            onValueChange={(v) => updateSettings({ sessionAlerts: v })}
            disabled={!settings.push}
          />
        </SectionCard>
        <Text variant="xs" color={colors.text3} center>
          {Platform.OS === 'android'
            ? 'Alerts keep coming while the "Background connection" notification is shown. They stop when your computer is off or offline, when you swipe the app away, or after you restart the phone, until you open the app again.'
            : 'Alerts appear only while the app is open.'}
        </Text>
      </>
    );
  }

  if (key === 'appearance') {
    body = (
      <>
        <Text variant="sm" color={colors.text2}>
          CHERNOBYL is monochrome by design — the only theme option is motion.
        </Text>
        <SectionCard>
          <View style={styles.appearRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyStrong">Theme</Text>
              <Text variant="xs" color={colors.text3}>
                Monochrome (light) — fixed
              </Text>
            </View>
            <Icon name="check" size={18} color={colors.black} />
          </View>
          <View style={styles.divider} />
          <ToggleRow
            label="Reduce motion"
            caption={
              settings.reduceMotion === 'on'
                ? 'Animations are off'
                : 'Follows the system accessibility setting'
            }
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
        <Text variant="sm" color={colors.text2}>
          The keys for your computer are kept in this phone&apos;s secure storage.
        </Text>
        <SectionCard>
          <View style={styles.hostRow}>
            <Icon name="phone" size={18} color={colors.text2} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyStrong">This device</Text>
              <Text variant="xs" color={colors.text3}>
                Active now · {Platform.OS}
              </Text>
            </View>
            <StatusDot tone="success" label="Active" />
          </View>
          <View style={styles.divider} />
          <View style={{ paddingHorizontal: spacing.md, paddingVertical: spacing.md, gap: spacing.sm }}>
            <DetailRow
              label="Computer"
              value={
                pairedDevice === undefined
                  ? 'Checking…'
                  : pairedDevice
                    ? `Connected as ${pairedDevice}`
                    : 'Not connected'
              }
              mono={false}
            />
            <DetailRow
              label="Access key"
              value={hasToken === null ? 'Checking…' : hasToken ? 'Stored securely' : 'Not stored'}
              mono={false}
            />
          </View>
        </SectionCard>
        <Button
          label="Remove the access key"
          variant="secondary"
          onPress={() => {
            void clearHostToken().then(() => {
              setHasToken(false);
              useAppStore.getState().addToast('Access key removed', 'success');
            });
          }}
        />
        {pairedDevice ? (
          <Button
            label="Disconnect this computer"
            variant="secondary"
            icon="logout"
            onPress={() => setConfirmUnpair(true)}
          />
        ) : null}
        <Text variant="xs" color={colors.text3} center>
          {pairedDevice
            ? 'Lost this phone? On your computer, open CHERNOBYL and press Remove next to the phone.'
            : 'There are no accounts. You can remove a phone at any time in CHERNOBYL on your computer.'}
        </Text>
      </>
    );
  }

  if (key === 'audit') {
    body = (
      <>
        <Text variant="sm" color={colors.text2}>
          Every approval decision recorded on this device, newest first.
        </Text>
        {audit.length === 0 ? (
          <EmptyState
            icon="clock"
            title="No decisions yet"
            caption="Approve or reject a request and the entry appears here."
            contour={false}
          />
        ) : (
          <SectionCard>
            {audit.map((row, i) => (
              <View key={row.id} style={i < audit.length - 1 ? styles.divider : undefined}>
                <View style={styles.auditRow}>
                  <View style={{ flex: 1, gap: 3 }}>
                    <View style={styles.auditHead}>
                      <Text variant="smStrong" color={row.decision === 'reject' ? colors.error : colors.success}>
                        {row.decision === 'reject' ? 'Rejected' : 'Approved'}
                      </Text>
                      <Text variant="xs" color={colors.text3}>
                        {row.agent} · {row.risk} risk
                      </Text>
                    </View>
                    <Text variant="mono" color={colors.text2} numberOfLines={2}>
                      {row.command}
                    </Text>
                  </View>
                  <Text variant="xs" color={colors.text3}>
                    {relativeTime(row.ts, now)}
                  </Text>
                </View>
              </View>
            ))}
          </SectionCard>
        )}
        <Text variant="xs" color={colors.text3} center>
          Stored in local SQLite on this device only.
        </Text>
      </>
    );
  }

  return (
    <Screen header={<PageHeader title={title} />}>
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
        visible={confirmUnpair}
        title="Disconnect this computer?"
        message="This phone forgets the computer. To connect again, scan a new code on it."
        note="Work that is already running on the computer goes on."
        confirmLabel="Disconnect"
        onConfirm={unpair}
        onCancel={() => setConfirmUnpair(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  appearRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  hostRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  auditRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  auditHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  realBadge: {
    backgroundColor: colors.black,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
});
