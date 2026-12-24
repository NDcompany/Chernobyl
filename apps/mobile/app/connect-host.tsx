/**
 * Connect your computer (modal): scans or parses the pairing payload, stores it in the
 * keystore and rebuilds the transport. A code read by this screen's own camera pairs at once;
 * a link, a pasted code, or a code that would replace another computer needs the
 * "Connect to this computer" tap.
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
import { PairingError, parsePairingPayload, type PairingCredential } from '@chernobyl/e2e';
import { colors, radii, spacing, typography, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore } from '@/store/appStore';
import {
  clearHostToken,
  readHostToken,
  readHostTokenHost,
  readPairing,
  saveHostToken,
  savePairing,
} from '@/platform/secure';
import { keepTokenOnPair, pairingNotices } from '@/utils/pairing';
import { Button, Text, TextField } from '@/ui/primitives';
import { Screen, PageHeader, Card } from '@/ui/surface';
import { Icon } from '@/ui/icons';

/** Codes made before 0.1.3 carry no access key; the person types it here. */
const keySchema = z.object({
  token: z
    .string()
    .trim()
    .refine((v) => v.length === 0 || v.length >= 8, 'An access key has at least 8 characters'),
});

type KeyForm = z.infer<typeof keySchema>;

export default function ConnectHostScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  const router = useRouter();
  const form = useForm<KeyForm>({ defaultValues: { token: '' } });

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
      setPairErr(
        e instanceof PairingError && e.code === 'unsupported-version'
          ? 'This code needs a newer CHERNOBYL app. Update the app on this phone.'
          : 'This is not a CHERNOBYL code. Scan the one CHERNOBYL shows on your computer.',
      );
      return null;
    }
  };

  // Pairing deep link (chernobyl://connect-host?payload=…, e.g. a QR read by
  // the system camera or a shared link): it only PREFILLS the confirm step —
  // pairing still needs the explicit "Connect to this computer" tap and the step
  // lists every endpoint, exactly as for a scanned QR. Arriving through it
  // counts as choosing "Connect your computer" on the entry screen.
  const params = useLocalSearchParams<{ payload?: string }>();
  // query parsing turns '+' into a space (form encoding) even when sent as
  // %2B; a payload is compact JSON + base64 and never holds a space, so the
  // mapping back is lossless (found on the emulator: a base64 '+' went missing)
  const linkPayload =
    typeof params.payload === 'string' ? params.payload.replace(/ /g, '+') : undefined;
  useEffect(() => {
    if (!linkPayload) return;
    if (!useAppStore.getState().authed) useAppStore.getState().signIn();
    // the link arrives from outside React, once per address
    // eslint-disable-next-line react-hooks/set-state-in-effect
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
    const tokenCheck = keySchema.shape.token.safeParse(typed);
    if (!tokenCheck.success) {
      setPairErr(tokenCheck.error.issues[0]?.message ?? 'That access key is not valid');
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
    useAppStore.getState().setComputer(pairing.host);
    useAppStore.getState().setJustPaired(true);
    useAppStore.getState().addToast('Code accepted', 'success', { detail: `Connecting to ${pairing.host}. The first time can take a minute.`, icon: 'link' });
    setPairBusy(false);
    // always land on home: after a deep link (system camera, shared link) a
    // plain back() went to a stale screen or out of the app
    router.replace('/');
  };

  return (
    <Screen header={<PageHeader title="Add a computer" />}>
      <Card style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
          <Icon name="link" size={16} color={colors.text2} />
          <Text variant="smStrong">Scan one code</Text>
        </View>
        <Text variant="sm" color={colors.text2}>
          On your computer, open CHERNOBYL and choose Connect a phone. Then scan the code it shows. You only need to do this once.
        </Text>

        {Platform.OS !== 'web' ? (
          <Button
            label="Scan the code"
            icon="grid"
            loading={pairBusy}
            onPress={() => {
              void openScanner();
            }}
            accessibilityLabel="Scan the code with the camera"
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
              accessibilityLabel="Code from your computer, as text"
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
              Computer: {pairing.host}
            </Text>
            <Text variant="xs" color={colors.text2}>
              This phone: {pairing.deviceId}
            </Text>
            {/* every endpoint, in dial order: the stored token is sent to each,
                so the user must be able to see all of them (security review) */}
            {pairing.endpoints.map((ep, i) => (
              <Text key={ep} variant="xs" color={colors.text2}>
                {pairing.endpoints.length > 1 ? `Address ${i + 1}: ` : 'Address: '}
                {ep}
              </Text>
            ))}
            <Text variant="xs" color={colors.text2}>
              Code works until: {new Date(pairing.expiresAtSec * 1000).toLocaleString()}
            </Text>
          </View>
        ) : null}
        {pairing ? (
          <Button
            label="Connect to this computer"
            icon="link"
            loading={pairBusy}
            onPress={() => {
              void pairWith(pairing, qrText);
            }}
          />
        ) : null}
        {!byHand ? (
          <Button
            label="No camera? Paste the code"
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
                accessibilityLabel="Camera. Point it at the code on your computer"
              >
                <CameraView
                  style={StyleSheet.absoluteFill}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={onBarcodeScanned}
                  onMountError={(e) => setPairErr(e.message || 'The camera did not start. Close it and try again.')}
                />
                <View style={styles.viewfinderFrame} pointerEvents="none" />
              </View>
              <Text
                variant="xs"
                color={colors.text2}
                center
              >
                Fit the whole code inside the frame
              </Text>
              {pairErr ? (
                <Text variant="xs" color={colors.error} center accessibilityRole="alert">
                  {pairErr}
                </Text>
              ) : null}
              <Button
                label="Close"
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
                CHERNOBYL can&apos;t use the camera
              </Text>
              <Text variant="sm" color={colors.text2} center>
                Allow the camera for CHERNOBYL in your phone&apos;s settings, or paste the code instead.
              </Text>
              <Button
                label="Paste the code"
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
                Allow the camera
              </Text>
              <Text variant="sm" color={colors.text2} center>
                CHERNOBYL uses the camera only to scan the code on your computer.
              </Text>
              <Button
                label="Allow the camera"
                variant="primary"
                onPress={() => {
                  void requestPermission();
                }}
                accessibilityLabel="Allow the camera"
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
          <TextField
            form={form}
            name="token"
            label="Access key"
            placeholder="Only for older codes"
            hint="Leave this empty unless the computer showed you an access key."
            secureTextEntry
            autoCapitalize="none"
          />
        </>
      ) : null}
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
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
    backgroundColor: colors.panel,
    justifyContent: 'center',
    alignItems: 'center',
  },
  viewfinderFrame: {
    width: '80%',
    aspectRatio: 1,
    borderWidth: 1,
    borderColor: colors.onPanel,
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
}));
