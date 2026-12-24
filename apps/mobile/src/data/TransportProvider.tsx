/**
 * Connects the transport to the query cache and the live transcript store
 * (one message stream, two reducers) and routes side effects (local
 * notifications and their taps, audit trail). Mounted once at the root layout.
 */
import { useEffect, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { router, usePathname } from 'expo-router';
import {
  FEATURE_TRANSCRIPT,
  createSeedSnapshot,
  type PermissionRequest,
  type ServerMessage,
  type Session,
  type Snapshot,
} from '@chernobyl/protocol';
import { createE2eTransport, parsePairingPayload } from '@chernobyl/e2e';
import { getTransport, hostUrl, resetTransport, setTransport, type Transport } from './transport';
import { ONION_OPEN_TIMEOUT_MS, onNetwork, openSocket, prepareOnion } from '@/platform/link';
import { isOnion } from '@/utils/onion';
import { createWsTransport } from './wsTransport';
import { readHostToken, readPairing, rotatePairingPsk } from '@/platform/secure';
import { applyMessage, queryClient, STATE_KEY } from './state';
import { applyLiveMessage } from './live';
import { useAppStore, type Settings } from '@/store/appStore';
import { initNotifications, notify, onNotificationOpen } from '@/platform/notify';
import * as connectionService from '@/platform/connectionService';
import { recordAudit } from '@/platform/storage';
import type { IconName } from '@/ui/icons';
import { PC_TURN_WORTH_MS, answersItself, justFinished, missedRequests } from '@/utils/alerts';
import { did } from './achievements';
import { starting, theComputer } from './computer';
import { agentById, computers, permissionHref, sessionById } from './selectors';

/** A lost connection longer than this is worth saying when it is back. */
const DOWN_WORTH_MS = 8000;

/**
 * Alerts are on: enabled in Settings, and signed in — sign-out promises the
 * user must sign in again to see approvals, so none are posted after it.
 */
const alertsOn = ({ authed, settings: s }: { authed: boolean; settings: Settings }): boolean =>
  authed && s.push && (s.approvalAlerts || s.sessionAlerts);

function agentName(snapshot: Snapshot | undefined, id: string): string {
  if (!snapshot) return 'Agent';
  return agentById(snapshot, id)?.name ?? 'Agent';
}

/** the screen in front, so an alert about it stays quiet */
let path = '';
const plain = (p: string) => {
  try {
    return decodeURIComponent(p.split('?')[0]);
  } catch {
    return p;
  }
};
const onScreen = (url: string) => plain(path) === plain(url);

/** A phone notification while the app is away, a message of our own while it is open. */
async function tell(title: string, body: string, url: string, icon: IconName): Promise<void> {
  if (AppState.currentState !== 'active') return notify(title, body, url);
  if (onScreen(url)) return;
  useAppStore.getState().addToast(title, 'default', { detail: body, icon, action: { label: 'Open', run: () => router.push(url) } });
}

/** when each turn began, for the ones that started on the computer */
const began = new Map<string, number>();

async function finished(before: Snapshot | undefined, session: Session): Promise<void> {
  const was = before && sessionById(before, session.id);
  const busy = session.status === 'running' || session.status === 'waiting';
  if (busy) {
    if (!began.has(session.id)) began.set(session.id, Date.now());
    return;
  }
  const since = began.get(session.id);
  began.delete(session.id);
  if (!justFinished(was, session)) return;
  const fromPc = session.livePc || was?.livePc;
  if (fromPc && since !== undefined && Date.now() - since < PC_TURN_WORTH_MS) return;
  await tell('Finished', `${session.title} · ${theComputer(session.hostId)}`, `/session/${session.id}`, 'check');
}

async function asksYou(snapshot: Snapshot | undefined, p: PermissionRequest): Promise<void> {
  // ADR-026: the computer answers this one itself; only questions and plans need the person
  if (answersItself(p, snapshot && sessionById(snapshot, p.sessionId))) return;
  if (AppState.currentState === 'active' && path === '/approvals') return;
  const live = useAppStore.getState().features.includes(FEATURE_TRANSCRIPT);
  await tell(
    `${agentName(snapshot, p.agentId)} on ${theComputer(p.hostId)} needs you`,
    `${p.title}: ${p.command}`,
    // the tap opens the conversation at its card (ADR-015 §5), else the request
    snapshot ? permissionHref(snapshot, p, live) : `/permission/${p.id}`,
    'shield-check',
  );
}

/** `before`: the snapshot as it was until this message. */
async function handleSideEffect(msg: ServerMessage, before: Snapshot | undefined): Promise<void> {
  const { authed, settings } = useAppStore.getState();
  const push = authed && settings.push;
  const snapshot = queryClient.getQueryData<Snapshot>(STATE_KEY);

  if (msg.type === 'permission_requested') {
    if (push && settings.approvalAlerts) await asksYou(snapshot, msg.permission);
    return;
  }

  if (msg.type === 'hello_ack') {
    // what happened while the phone could not hear it; an open app shows it already
    if (!snapshot || !before || !push || AppState.currentState === 'active') return;
    if (settings.approvalAlerts) {
      for (const p of missedRequests(before, snapshot).slice(0, 3)) await asksYou(snapshot, p);
    }
    if (settings.sessionAlerts) {
      for (const s of snapshot.sessions) await finished(before, s);
    }
    return;
  }

  if (msg.type === 'session_updated') {
    if (push && settings.sessionAlerts) await finished(before, msg.session);
    return;
  }

  if (msg.type === 'permission_resolved') {
    const p = msg.permission;
    recordAudit({
      permissionId: p.id,
      agent: agentName(snapshot, p.agentId),
      command: p.command,
      decision: p.decision ?? p.status,
      risk: p.risk,
      ts: p.decidedAt ?? Date.now(),
    });
  }
}

/** The computer is there: say so once after pairing, and after an absence the person noticed. */
function greet(snapshot: Snapshot | undefined, downSince: number | null): void {
  const store = useAppStore.getState();
  const all = snapshot ? computers(snapshot) : [];
  if (all.length === 1) store.setComputer(all[0].name);
  const active = AppState.currentState === 'active';
  if (store.justPaired || (active && downSince !== null && Date.now() - downSince > DOWN_WORTH_MS)) {
    store.setJustPaired(false);
    store.addToast(`Connected to ${theComputer()}`, 'success', { icon: 'monitor' });
  }
  if (!active) return;
  did({ type: 'connected' });
  if (store.user.name && store.user.photo) did({ type: 'introduced' });
}

const EMPTY_SNAPSHOT: Snapshot = { hosts: [], agents: [], sessions: [], permissions: [], activity: [] };

export function TransportProvider({ children }: { children: ReactNode }) {
  // Rebuilt whenever the credential changes (a new pairing was saved).
  const epoch = useAppStore((s) => s.transportEpoch);

  const here = usePathname();
  useEffect(() => {
    path = here;
  }, [here]);

  // a tapped alert opens what it is about, also when it launched the app
  useEffect(() => onNotificationOpen((url) => router.push(url)), []);

  useEffect(() => {
    let disposed = false;
    let cleanupTransport: Transport | null = null;
    let unsubMessages: (() => void) | null = null;
    let unsubStatus: (() => void) | null = null;
    // ADR-011 §4: the Android foreground service exists only to deliver alerts,
    // so it runs only for a real paired transport, while alerts are on and the
    // notification permission lets them post, and never for a credential the
    // companion refused (section 9). Re-decided whenever any of that changes.
    let e2e = false;
    // any real host (E2E pairing or the dev plaintext URL), i.e. not the demo
    let live = false;
    let onion: string | undefined;
    let canPost = false;
    let serviceText = `Connecting to ${theComputer()}…`;
    // the connection is up before the first message comes, so remember how long it was away
    const away = { since: useAppStore.getState().downSince };
    const syncService = () => {
      if (disposed) return;
      const want =
        e2e && canPost && alertsOn(useAppStore.getState()) && cleanupTransport?.status() !== 'denied';
      if (!want) {
        connectionService.stop();
      } else if (AppState.currentState === 'active') {
        // Android 12+ refuses a background start: the next 'active' retries,
        // which also covers a start the OS refused. A running service only
        // re-posts its notification.
        connectionService.start('Background connection', serviceText);
      }
    };
    // sign-in / sign-out and the alert settings switch the service
    const unsubStore = useAppStore.subscribe((s, prev) => {
      if (alertsOn(s) !== alertsOn(prev)) syncService();
    });
    // Back in the foreground or on a network: a reconnect sitting in backoff (the
    // OS may have frozen timers or dropped the socket while backgrounded) dials
    // now. A session that still looks connected is checked with a short ping.
    // Never re-dial a denied credential (section 9).
    const wake = () => {
      const s = cleanupTransport?.status();
      if (cleanupTransport && (s === 'reconnecting' || s === 'connected')) cleanupTransport.connect();
    };
    const network = onNetwork(wake);
    const appState = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      useAppStore.getState().restartDown();
      away.since = useAppStore.getState().downSince;
      wake();
      // asks nothing: picks up a permission granted in system settings meanwhile
      void initNotifications(false).then((ok) => {
        canPost = ok;
        syncService();
      });
    });

    void (async () => {
      // Build the transport here (awaiting keystore reads) and install it
      // before any command resolves a transport via getTransport().
      // Order of authority: a saved pairing wins (real E2E handshake against
      // the QR endpoint), then EXPO_PUBLIC_HOST_WS_URL (loopback dev parity),
      // then the mock transport.
      const token = await readHostToken();
      const withToken = (u: string) =>
        token ? `${u}${u.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}` : u;
      const pairingJson = await readPairing();

      let active: Transport;
      if (pairingJson) {
        try {
          const cred = parsePairingPayload(pairingJson);
          onion = cred.endpoints.find(isOnion);
          // ordered endpoint list (ADR-011 §2 / S10): every advertised
          // endpoint, in QR order, each carrying the keystore token
          active = createE2eTransport({
            endpoints: cred.endpoints.map(withToken),
            pairing: cred,
            openSocket,
            // the onion address comes last: nearer ways in are faster
            lastOpenTimeoutMs: onion ? ONION_OPEN_TIMEOUT_MS : undefined,
            // the companion replaces the QR's key with a device key at first
            // use; the transport acks only once the keystore holds it
            onRekey: (psk) => rotatePairingPsk(cred.deviceId, psk),
          });
          setTransport(active);
          e2e = true;
          live = true;
        } catch (e) {
          // A corrupt stored pairing must not brick the app — surface it.
          useAppStore
            .getState()
            .addToast(e instanceof Error ? e.message : 'Stored pairing is invalid', 'error');
          const url = hostUrl();
          if (url) {
            active = createWsTransport(withToken(url));
            setTransport(active);
            live = true;
          } else {
            active = getTransport();
          }
        }
      } else {
        const url = hostUrl();
        if (url) {
          active = createWsTransport(withToken(url));
          setTransport(active);
          live = true;
        } else {
          active = getTransport();
        }
      }
      if (disposed) {
        resetTransport();
        return;
      }
      cleanupTransport = active;
      // The cache follows the transport (ADR-009): a live host starts empty
      // until its hello_ack snapshot arrives — never with the demo seed shown
      // as live — and demo mode (e.g. after unpairing) gets the seed back.
      queryClient.setQueryData<Snapshot>(STATE_KEY, live ? EMPTY_SNAPSHOT : createSeedSnapshot());
      unsubMessages = active.subscribe((msg) => {
        const before = queryClient.getQueryData<Snapshot>(STATE_KEY);
        applyMessage(msg);
        applyLiveMessage(msg);
        if (msg.type === 'hello_ack') {
          useAppStore.getState().setFeatures(msg.features ?? []);
          if (live) greet(queryClient.getQueryData<Snapshot>(STATE_KEY), away.since);
          away.since = null;
        }
        useAppStore.getState().trackCommand(msg);
        void handleSideEffect(msg, before);
      });
      unsubStatus = active.subscribeStatus((s) => {
        useAppStore.getState().setConnection(s);
        away.since = useAppStore.getState().downSince ?? away.since;
        if (!e2e) return;
        const far = onion;
        if (far && (s === 'connecting' || s === 'reconnecting')) {
          // on the home network the PC answers well within this time
          setTimeout(() => {
            if (!disposed && active.status() !== 'connected') prepareOnion(far);
          }, 700);
        }
        if (s === 'denied') {
          // the ongoing notification would just vanish: say that alerts stopped
          if (alertsOn(useAppStore.getState()) && AppState.currentState !== 'active') {
            void notify(
              `${starting(theComputer())} no longer allows this phone`,
              'Alerts have stopped. Open CHERNOBYL and scan a new code.',
            );
          }
          syncService(); // stops it
        } else if (s === 'connected' || s === 'reconnecting') {
          // 'handshaking' keeps the current text (Connecting… / Reconnecting…)
          serviceText =
            s === 'connected'
              ? `Connected to ${theComputer()}`
              : `Reconnecting to ${theComputer()}…`;
          connectionService.update(serviceText);
        }
      });
      active.connect();
      // the permission dialog is shown for a real host only (demo mode never
      // asks); the service waits for the answer
      void initNotifications(live).then((ok) => {
        canPost = ok;
        syncService();
      });
    })();

    return () => {
      disposed = true;
      appState.remove();
      network?.remove();
      unsubStore();
      unsubMessages?.();
      unsubStatus?.();
      cleanupTransport?.close();
      resetTransport();
      // unpair / re-pair rebuild the transport through this cleanup
      connectionService.stop();
    };
  }, [epoch]);

  return <>{children}</>;
}
