/**
 * Opens connections for the transport. An onion address (the PC from anywhere, services/link-rs)
 * goes through the native module, which gives a port on this phone that leads there; every
 * other address is dialled as it is.
 */
import { openDirect, type SocketLike } from '@chernobyl/e2e';
import { requireOptionalNativeModule } from 'expo';
import { isOnion, onionOf, throughPort } from '@/utils/onion';

const native = requireOptionalNativeModule<{
  open(address: string): Promise<number>;
  addListener(event: 'onNetwork', cb: () => void): { remove(): void };
}>('Link');

/** Calls `cb` when the phone gets a network or moves to another one. */
export const onNetwork = (cb: () => void): { remove(): void } | undefined =>
  native?.addListener('onNetwork', cb);

/** Joining the network and finding the PC takes 10 to 25 s the first time. */
export const ONION_OPEN_TIMEOUT_MS = 60_000;

/** Looks for the way to the PC's onion address while nearer addresses are still tried. */
export function prepareOnion(url: string): void {
  const address = onionOf(url);
  if (address) native?.open(address).catch(() => {}); // the real dial reports what is wrong
}

export function openSocket(url: string): SocketLike {
  if (!isOnion(url)) return openDirect(url);
  if (!native) throw new Error('this build cannot open onion addresses');
  return throughPort(url, (address) => native.open(address), openDirect);
}
