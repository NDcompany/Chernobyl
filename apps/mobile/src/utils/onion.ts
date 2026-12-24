import type { SocketLike } from '@chernobyl/e2e';

const ONION = /^ws:\/\/([a-z2-7]{56}\.onion)(?=[/?]|$)/;

export const onionOf = (url: string): string | undefined => ONION.exec(url)?.[1];
export const isOnion = (url: string): boolean => ONION.test(url);

/**
 * A socket that first asks for the local port behind `url`'s onion address and then dials it.
 * The transport sees one socket: closing it while the port is still awaited cancels the dial.
 */
export function throughPort(
  url: string,
  portFor: (address: string) => Promise<number>,
  dial: (url: string) => SocketLike,
): SocketLike {
  let inner: SocketLike | null = null;
  let closed = false;
  const socket: SocketLike = {
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send: (data) => inner?.send(data),
    close(code, reason) {
      closed = true;
      inner?.close(code, reason);
    },
  };
  void portFor(onionOf(url)!)
    .then((port) => {
      if (closed) return;
      inner = dial(url.replace(ONION, `ws://127.0.0.1:${port}`));
      inner.onopen = (ev) => socket.onopen?.(ev);
      inner.onmessage = (ev) => socket.onmessage?.(ev);
      inner.onerror = (ev) => socket.onerror?.(ev);
      inner.onclose = (ev) => socket.onclose?.(ev);
    })
    .catch(() => {
      if (!closed) socket.onclose?.({});
    });
  return socket;
}
