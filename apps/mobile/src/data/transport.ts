/**
 * Transport abstraction: mock (default, offline demo) or WebSocket host API.
 * Both emit the same ServerMessage stream and resolve the same command acks.
 */
import type { ClientMessage, ServerMessage } from '@chernobyl/protocol';
import type { TransportStatus as E2eStatus } from '@chernobyl/e2e';
import { createMockTransport } from './mockTransport';
import { createWsTransport } from './wsTransport';

/**
 * All transport statuses, including the E2E handshake's honest authorization
 * states ('handshaking' = authorizing with the host, 'denied' = credential
 * refused — terminal, not retried). Mock/ws emit a subset.
 */
export type TransportStatus = E2eStatus;

export type Ack = Extract<ServerMessage, { type: 'ack' }>;

export interface Transport {
  readonly kind: 'mock' | 'websocket';
  connect(): void;
  close(): void;
  /** Sends a command; rejects when the host is unreachable or it times out. */
  send(msg: ClientMessage): Promise<Ack>;
  subscribe(cb: (m: ServerMessage) => void): () => void;
  subscribeStatus(cb: (s: TransportStatus) => void): () => void;
  status(): TransportStatus;
}

let transport: Transport | null = null;

/** Set EXPO_PUBLIC_HOST_WS_URL (e.g. ws://10.0.4.21:8787) to use the real host. */
export function hostUrl(): string | undefined {
  return process.env.EXPO_PUBLIC_HOST_WS_URL;
}

/** Install the transport of the computer on screen (links.ts), before any command resolves one. */
export function setTransport(next: Transport): void {
  transport = next;
}

export function getTransport(): Transport {
  if (!transport) {
    const url = hostUrl();
    transport = url ? createWsTransport(url) : createMockTransport();
  }
  return transport;
}

/** The active transport's kind — 'mock' (simulation) or 'websocket' (live). */
export function transportKind(): Transport['kind'] {
  return getTransport().kind;
}

/**
 * A paired computer whose key can no longer be read from the keystore: it reads
 * as "not allowed", whose cure is the right one (scan a new code).
 */
export function createDeadTransport(): Transport {
  return {
    kind: 'websocket',
    connect: () => undefined,
    close: () => undefined,
    send: () => Promise.reject(new Error('offline')),
    subscribe: () => () => undefined,
    subscribeStatus: (cb) => {
      cb('denied');
      return () => undefined;
    },
    status: () => 'denied',
  };
}

/** Forget the active transport (the provider closed it) so the next getTransport() rebuilds it. */
export function resetTransport(): void {
  transport = null;
}
