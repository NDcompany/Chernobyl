/**
 * Connect a host (modal) — TWO paths, honestly labeled (ADR-009):
 *  - Pair with QR: scans or parses the host's pairing payload, stores it in the
 *    keystore and rebuilds the transport — a REAL E2E connection. A code read by
 *    this screen's own camera pairs at once; a link, a pasted payload, or a code
 *    that would replace another host needs the "Pair with this host" tap.
 *  - Manual form (behind "Enter it by hand"): adds a dashboard host record (prototype simulation);
 *    the token still goes to the keystore only.
 */
import { useEffect, useRef, useState } from 'react';
import { Modal, Platform, StyleSheet, TextInput, View } from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  CameraView,
  PermissionStatus,
  useCameraPermissions,
  type BarcodeScanningResult,
} from 'expo-camera';
import { nextId, type EventEnvelope, type Host } from '@chernobyl/protocol';
import { PairingError, parsePairingPayload, type PairingCredential } from '@chernobyl/e2e';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import { useAppStore } from '@/store/appStore';
import { applyMessage } from '@/data/state';
import { zodHandler } from '@/forms/zodBridge';
import {
  clearHostToken,
  readHostToken,
  readHostTokenHost,
  readPairing,
  saveHostToken,
  savePairing,
} from '@/platform/secure';
import { keepTokenOnPair, pairingNotices } from '@/utils/pairing';
import { Button, Chip, Text, TextField } from '@/ui/primitives';
import { Screen, PageHeader, Card } from '@/ui/surface';
import { Icon } from '@/ui/icons';

/** This screen's local mock events still need an envelope (protocol v2). */
let localSeq = 0;
function localEvent<T extends { type: string }>(msg: T): T & EventEnvelope {
  localSeq += 1;
  return { ...msg, seq: localSeq, eventId: nextId('evt'), occurredAt: Date.now() };
}

const hostSchema = z.object({
  name: z.string().trim().min(2, 'Give the host a name (2+ characters)'),
  address: z
    .string()
    .trim()
    .min(1, 'Enter a hostname or IP')
    .regex(/^[a-zA-Z0-9._-]+(:\d{1,5})?$/, 'Use a hostname or IP, optionally with :port'),
  token: z
    .string()
    .trim()
    .refine((v) => v.length === 0 || v.length >= 8, 'Tokens are at least 8 characters'),
  kind: z.enum(['local', 'remote']),
});

type HostForm = z.infer<typeof hostSchema>;

export default function ConnectHostScreen() {
  const authed = useAppStore((s) => s.authed);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const form = useForm<HostForm>({
    defaultValues: { name: '', address: '', token: '', kind: 'local' },
  });
  const kind = form.watch('kind');

  // QR pairing path (real connection): raw payload text → validated credential.
  const [qrText, setQrText] = useState('');
  const [pairing, setPairing] = useState<PairingCredential | null>(null);
  const [pairErr, setPairErr] = useState<string | null>(null);
  const [pairBusy, setPairBusy] = useState(false);
  // where the payload on the confirm step came from, and the pairing it would replace
  const [fromLink, setFromLink] = useState(false);
  const [currentHost, setCurrentHost] = useState<string | null>(null);
  useEffect(() => {
    void readPairing().then((json) => {
      try {
        setCurrentHost(json ? parsePairingPayload(json).host : null);
      } catch {
        setCurrentHost(null); // a corrupt stored pairing is replaced silently, as before
      }
    });
  }, []);

  // Camera QR scanning state
  const [scanning, setScanning] = useState(false);
  const [byHand, setByHand] = useState(Platform.OS === 'web');
  const isScanningRef = useRef(false);
  const [permission, requestPermission] = useCameraPermissions();

  const isPermissionGranted = permission?.granted === true;
  const isPermissionDenied = Boolean(
    permission &&
      !permission.granted &&
      (permission.status === PermissionStatus.DENIED || !permission.canAskAgain),
  );

  const handlePayload = (text: string, viaLink = false): PairingCredential | null => {
    setQrText(text);
    setFromLink(viaLink);
    setPairing(null);
    setPairErr(null);
    const trimmed = text.trim();
    if (!trimmed) return null;
    try {
      const cred = parsePairingPayload(trimmed);
      if (cred.expiresAtSec * 1000 < Date.now()) {
        setPairErr('This code has expired. Open a new one on the computer.');
        return null;
      }
      setPairing(cred);
      return cred;
    } catch (e) {
      setPairErr(e instanceof PairingError ? e.message : 'Not a CHERNOBYL pairing code');
      return null;
    }
  };

  // Pairing deep link (chernobyl://connect-host?payload=…, e.g. a QR read by
  // the system camera or a shared link): it only PREFILLS the confirm step —
  // pairing still needs the explicit "Pair with this host" tap and the step
  // lists every endpoint, exactly as for a scanned QR. Arriving through it
  // counts as choosing "Pair with a host" on the entry screen.
  const params = useLocalSearchParams<{ payload?: string }>();
  // query parsing turns '+' into a space (form encoding) even when sent as
  // %2B; a payload is compact JSON + base64 and never holds a space, so the
  // mapping back is lossless (found on the emulator: a base64 '+' went missing)
  const linkPayload =
    typeof params.payload === 'string' ? params.payload.replace(/ /g, '+') : undefined;
  useEffect(() => {
    if (!linkPayload) return;
    if (!useAppStore.getState().authed) useAppStore.getState().signIn();
    handlePayload(linkPayload, true);
  }, [linkPayload]);

  if (!authed && !linkPayload) return <Redirect href="/sign-in" />;

  const openScanner = async () => {
    setPairErr(null);
    isScanningRef.current = false;
    setScanning(true);
    if (!permission?.granted && permission?.canAskAgain) {
      await requestPermission();
    }
  };

  const closeScanner = () => {
    setScanning(false);
    isScanningRef.current = false;
  };

  const onBarcodeScanned = (result: BarcodeScanningResult) => {
    if (isScanningRef.current) return;
    isScanningRef.current = true;
    const cred = handlePayload(result.data);
    if (cred) {
      setScanning(false);
      isScanningRef.current = false;
      // pointing this camera at the code is the consent; only replacing another host asks
      if (!currentHost || currentHost === cred.host) void pairWith(cred, result.data);
    } else {
      setTimeout(() => {
        isScanningRef.current = false;
      }, 1200);
    }
  };

  const pairWith = async (pairing: PairingCredential, raw: string) => {
    // a token in the token field is entered for THIS pairing (the documented
    // order: token first, then scan); an empty field takes the QR's own token
    const typed = form.getValues('token').trim() || (pairing.token ?? '');
    const tokenCheck = hostSchema.shape.token.safeParse(typed);
    if (!tokenCheck.success) {
      setPairErr(tokenCheck.error.issues[0]?.message ?? 'Invalid token');
      return;
    }
    setPairBusy(true);
    if (typed) {
      await saveHostToken(typed, pairing.host);
    } else {
      // a stored token is kept only for the host it was entered for: another
      // host's token must never ride along to this pairing's endpoints
      const stored = await readHostToken();
      if (stored && keepTokenOnPair(await readHostTokenHost(), currentHost, pairing.host)) {
        await saveHostToken(stored, pairing.host);
      } else {
        await clearHostToken();
      }
    }
    await savePairing(raw.trim());
    // credential changed → the provider tears the transport down and
    // rebuilds it through the real handshake
    useAppStore.getState().bumpTransport();
    useAppStore.getState().addToast('Paired — reconnecting', 'success');
    setPairBusy(false);
    // always land on home: after a deep link (system camera, shared link) a
    // plain back() went to a stale screen or out of the app
    router.replace('/');
  };

  const submit = zodHandler(hostSchema, form, (data) => {
    setBusy(true);
    const host: Host = {
      id: nextId('h'),
      name: data.name,
      kind: data.kind,
      platform: data.kind === 'local' ? 'This device' : 'Linux',
      address: data.address,
      status: 'connecting',
      lastSeenAt: Date.now(),
      // ADR-009: added by the simulated handshake below, never a live host
      simulated: true,
    };
    if (data.token) {
      // bound to the stored pairing (if any); a live transport, possibly
      // 'denied' for the old token, is rebuilt so the new token is used now
      void saveHostToken(data.token, currentHost).then(() => {
        if (currentHost) useAppStore.getState().bumpTransport();
      });
    }
    applyMessage(localEvent({ type: 'host_updated', host }));
    // simulated handshake — a real build waits for the host's hello_ack
    setTimeout(() => {
      applyMessage(
        localEvent({
          type: 'host_updated',
          host: { ...host, status: 'connected', lastSeenAt: Date.now() },
        }),
      );
      applyMessage(
        localEvent({
          type: 'activity',
          event: {
            id: nextId('ev'),
            ts: Date.now(),
            kind: 'host',
            text: `${host.name} connected`,
            refId: host.id,
          },
        }),
      );
      useAppStore.getState().addToast(`${host.name} connected`, 'success');
      setBusy(false);
      router.back();
    }, 1100);
  });

  return (
    <Screen header={<PageHeader title="Connect a host" />}>
      <Card style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
          <Icon name="link" size={16} color={colors.text2} />
          <Text variant="smStrong">Pair with your computer</Text>
        </View>
        <Text variant="sm" color={colors.text2}>
          On the computer, open Pair phone with CHERNOBYL from the Start menu, then scan the code it shows.
        </Text>

        {Platform.OS !== 'web' ? (
          <Button
            label="Scan QR code"
            icon="grid"
            loading={pairBusy}
            onPress={() => {
              void openScanner();
            }}
            accessibilityLabel="Scan pairing QR code with camera"
          />
        ) : null}

        {byHand ? (
          <>
            <TextInput
              value={qrText}
              onChangeText={(text) => {
                handlePayload(text);
              }}
              multiline
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              placeholder={'{"v":1,"host":"…","dev":"…"}'}
              placeholderTextColor={colors.text3}
              style={styles.qrInput}
              accessibilityLabel="Pairing payload from the host"
            />
            {pairErr ? (
              <Text variant="xs" color={colors.error} accessibilityRole="alert">
                {pairErr}
              </Text>
            ) : null}
          </>
        ) : pairErr ? (
          <Text variant="xs" color={colors.error} accessibilityRole="alert">
            {pairErr}
          </Text>
        ) : null}

        {pairing ? (
          <View style={{ gap: 2 }}>
            {pairingNotices(currentHost, fromLink).map((n) => (
              <Text key={n} variant="xs" color={colors.warning} accessibilityRole="alert">
                {n}
              </Text>
            ))}
            <Text variant="xs" color={colors.text2}>
              Host: {pairing.host}
            </Text>
            <Text variant="xs" color={colors.text2}>
              Device: {pairing.deviceId}
            </Text>
            {/* every endpoint, in dial order: the stored token is sent to each,
                so the user must be able to see all of them (security review) */}
            {pairing.endpoints.map((ep, i) => (
              <Text key={ep} variant="xs" color={colors.text2}>
                {pairing.endpoints.length > 1 ? `Endpoint ${i + 1}: ` : 'Endpoint: '}
                {ep}
              </Text>
            ))}
            <Text variant="xs" color={colors.text2}>
              Expires: {new Date(pairing.expiresAtSec * 1000).toLocaleString()}
            </Text>
          </View>
        ) : null}
        {pairing ? (
          <Button
            label="Pair with this host"
            icon="link"
            loading={pairBusy}
            onPress={() => {
              void pairWith(pairing, qrText);
            }}
          />
        ) : null}
        {!byHand ? (
          <Button
            label="No camera? Enter it by hand"
            variant="ghost"
            onPress={() => setByHand(true)}
          />
        ) : null}
      </Card>

      {/* its own window, never inside the scrolling page: Android's overscroll
          stretch blacks out part of a camera surface */}
      <Modal visible={scanning} animationType="slide" onRequestClose={closeScanner}>
        <View style={styles.scanner}>
          {isPermissionGranted ? (
            <>
              <View
                style={styles.cameraContainer}
                accessible
                accessibilityLabel="Camera viewfinder. Point camera at the pairing QR code displayed by companion pair on the host"
              >
                <CameraView
                  style={StyleSheet.absoluteFill}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={onBarcodeScanned}
                  onMountError={(e) => setPairErr(e.message || 'Camera failed to start')}
                />
                <View style={styles.viewfinderFrame} pointerEvents="none" />
              </View>
              <Text
                variant="xs"
                color={colors.text2}
                center
              >
                Fit the whole QR code on your computer inside the frame
              </Text>
              {pairErr ? (
                <Text variant="xs" color={colors.error} center accessibilityRole="alert">
                  {pairErr} — point at code again to retry
                </Text>
              ) : null}
              <Button
                label="Close scanner"
                icon="x"
                variant="secondary"
                onPress={closeScanner}
                accessibilityLabel="Close QR camera scanner"
              />
            </>
          ) : isPermissionDenied ? (
            <View style={styles.permissionBox}>
              <Icon name="lock" size={24} color={colors.error} />
              <Text variant="smStrong" color={colors.error} center>
                Camera access denied
              </Text>
              <Text variant="sm" color={colors.text2} center>
                Camera permission was denied. You can enable it in device settings, or paste the pairing payload instead.
              </Text>
              <Button
                label="Use paste instead"
                variant="secondary"
                onPress={() => {
                  closeScanner();
                  setByHand(true);
                }}
                accessibilityLabel="Close camera scanner and return to paste field"
              />
            </View>
          ) : (
            <View style={styles.permissionBox}>
              <Icon name="eye" size={24} color={colors.text2} />
              <Text variant="smStrong" center>
                Camera permission required
              </Text>
              <Text variant="sm" color={colors.text2} center>
                Camera permission has not been granted yet. Allow camera access to scan the host pairing QR code.
              </Text>
              <Button
                label="Grant camera permission"
                variant="primary"
                onPress={() => {
                  void requestPermission();
                }}
                accessibilityLabel="Grant camera permission"
              />
              <Button
                label="Cancel"
                variant="ghost"
                onPress={closeScanner}
                accessibilityLabel="Cancel camera scan and return to paste field"
              />
            </View>
          )}
        </View>
      </Modal>

      {byHand ? (
        <>
          <TextField form={form} name="name" label="Name" placeholder="Studio Mac" />
          <TextField
            form={form}
            name="address"
            label="Address"
            placeholder="10.0.4.21:8787"
            hint="Hostname or IP, optionally with port"
            keyboardType="url"
            autoCapitalize="none"
          />
          <TextField
            form={form}
            name="token"
            label="Access token"
            placeholder="Paste the host token"
            hint="Leave empty when you scan a QR code: it brings the token. Stored in the device keystore — never in the database. Pair with this host also saves it for that pairing."
            secureTextEntry
            autoCapitalize="none"
          />

          <View style={{ gap: 6 }}>
            <Text variant="smStrong">Type</Text>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Chip label="Local" active={kind === 'local'} onPress={() => form.setValue('kind', 'local')} />
              <Chip label="Remote" active={kind === 'remote'} onPress={() => form.setValue('kind', 'remote')} />
            </View>
          </View>

          <Button label="Connect host" icon="arrow-right" loading={busy} onPress={submit} />

          <View style={styles.note}>
            <Text variant="xs" color={colors.text3} center>
              The form above adds a dashboard host record only — a prototype flow. Pairing with QR
              is what opens a real connection; then commands run on the host under its permission
              enforcement.
            </Text>
          </View>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  note: { paddingTop: spacing.xs },
  qrInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    padding: spacing.sm,
    minHeight: 88,
    textAlignVertical: 'top',
    fontFamily: typography.mono.fontFamily,
    fontSize: typography.xs.fontSize,
    color: colors.text,
  },
  scanner: {
    flex: 1,
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    backgroundColor: colors.white,
  },
  cameraContainer: {
    width: '100%',
    aspectRatio: 3 / 4,
    borderRadius: radii.md,
    overflow: 'hidden',
    backgroundColor: colors.black,
    justifyContent: 'center',
    alignItems: 'center',
  },
  viewfinderFrame: {
    width: '80%',
    aspectRatio: 1,
    borderWidth: 1,
    borderColor: colors.white,
    borderRadius: radii.sm,
  },
  permissionBox: {
    padding: spacing.lg,
    borderRadius: radii.md,
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    gap: spacing.sm,
  },
});
