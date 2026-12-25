/**
 * Secrets live in the OS keystore/keychain (expo-secure-store) — never in
 * the SQLite database or in plain state. Each paired computer has its own
 * pairing and access token (ADR-030), so one computer's token can never go to
 * another one's addresses. `id` is the pairing's host id.
 */
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { parsePairingPayload } from '@chernobyl/e2e';
import { secretName } from '@/utils/computers';

/** web has no secure store (and a failed keystore write): memory, for the session only */
const webSecrets = new Map<string, string>();
const OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED };

const pairingKey = (id: string) => `chernobyl_pairing.${secretName(id)}`;
const tokenKey = (id: string) => `chernobyl_host_token.${secretName(id)}`;

async function saveSecret(key: string, value: string): Promise<void> {
  if (Platform.OS !== 'web') {
    try {
      await SecureStore.setItemAsync(key, value, OPTIONS);
      webSecrets.delete(key);
      return;
    } catch {
      /* fall back to memory */
    }
  }
  webSecrets.set(key, value);
}

async function readSecret(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return webSecrets.get(key) ?? null;
  try {
    return webSecrets.get(key) ?? (await SecureStore.getItemAsync(key)) ?? null;
  } catch {
    return null;
  }
}

async function deleteSecret(key: string): Promise<void> {
  webSecrets.delete(key);
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    /* nothing to clear */
  }
}

export const saveHostToken = (id: string, token: string): Promise<void> => saveSecret(tokenKey(id), token);
export const readHostToken = (id: string): Promise<string | null> => readSecret(tokenKey(id));
export const clearHostToken = (id: string): Promise<void> => deleteSecret(tokenKey(id));

/**
 * The pairing payload (QR JSON) IS the credential — it carries the PSK, so it
 * lives in the keystore exactly like the host token, never in SQLite or plain
 * state (ADR-002/012). Stored as the raw scanned/pasted text (its `psk` later
 * replaced by the rotated device key, see rotatePairingPsk); validated by
 * parsePairingPayload on every read.
 */
export const savePairing = (id: string, payloadJson: string): Promise<void> => saveSecret(pairingKey(id), payloadJson);
export const readPairing = (id: string): Promise<string | null> => readSecret(pairingKey(id));

/**
 * Swaps the stored pairing's PSK for the device key the companion rotated it
 * to at first use (ADR-011 addendum); the rest of the payload is kept. Rejects
 * when the stored pairing is no longer this device's (re-paired meanwhile) or
 * the keystore write fails: the transport then withholds its ack and keeps the
 * old key, so a failed write can never lock the phone out. Unlike savePairing
 * there is no in-memory fallback, since the ack must mean "stored".
 */
export async function rotatePairingPsk(id: string, deviceId: string, pskB64: string): Promise<void> {
  const payload = JSON.parse((await readPairing(id)) ?? 'null') as Record<string, unknown> | null;
  if (payload?.dev !== deviceId) throw new Error('stored pairing changed');
  const rotated = JSON.stringify({ ...payload, psk: pskB64 });
  if (Platform.OS !== 'web') await SecureStore.setItemAsync(pairingKey(id), rotated, OPTIONS);
  if (Platform.OS === 'web' || webSecrets.has(pairingKey(id))) webSecrets.set(pairingKey(id), rotated);
}

/** Forgets the computer: its key and its token. */
export async function clearPairing(id: string): Promise<void> {
  await Promise.all([deleteSecret(pairingKey(id)), clearHostToken(id)]);
}

/**
 * Up to 0.3.2 there was one pairing under one name. Moves it to its own place and
 * returns its id. The old one goes only once the copy reads back, so an app closed
 * halfway loses nothing.
 */
export async function adoptOldPairing(): Promise<string | null> {
  const old = await readSecret('chernobyl_pairing');
  if (!old) return null;
  let id: string | null = null;
  try {
    id = parsePairingPayload(old).host;
  } catch {
    /* damaged: nothing can use it */
  }
  if (id) {
    const token = await readSecret('chernobyl_host_token');
    const owner = await readSecret('chernobyl_host_token_host');
    if (token && (owner === null || owner === id)) await saveHostToken(id, token);
    await savePairing(id, old);
    if ((await readPairing(id)) !== old) return null;
  }
  for (const key of ['chernobyl_pairing', 'chernobyl_host_token', 'chernobyl_host_token_host']) await deleteSecret(key);
  return id;
}
