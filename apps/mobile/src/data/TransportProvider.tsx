/**
 * Keeps a connection to every paired computer (ADR-030). The one on screen feeds
 * the query cache and the live transcript store (one message stream, two
 * reducers); all of them route side effects (local notifications and their
 * taps, audit trail). Mounted once at the root layout.
 */
import { useEffect, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { usePathname } from 'expo-router';
import {
  FEATURE_TRANSCRIPT,
  type PermissionRequest,
  type ServerMessage,
  type Session,
  type Snapshot,
} from '@chernobyl/protocol';
import { createE2eTransport, parsePairingPayload } from '@chernobyl/e2e';
import { createDeadTransport, getTransport, hostUrl, resetTransport, type TransportStatus } from './transport';
import { ONION_OPEN_TIMEOUT_MS, onNetwork, openSocket, prepareOnion } from '@/platform/link';
import { isOnion } from '@/utils/onion';
import { createWsTransport } from './wsTransport';
import { adoptOldPairing, readHostToken, readPairing, rotatePairingPsk } from '@/platform/secure';
import { applyServerMessage } from './reducer';
import { queryClient, STATE_KEY } from './state';
import { applyLiveMessage } from './live';
import { useAppStore, type Settings } from '@/store/appStore';
import { initNotifications, notify, onNotificationOpen, unnotify } from '@/platform/notify';
import * as connectionService from '@/platform/connectionService';
import { recordAudit } from '@/platform/storage';
import type { IconName } from '@/ui/icons';
import { PC_TURN_WORTH_MS, answeredMeanwhile, answersItself, justFinished, missedRequests } from '@/utils/alerts';
import { serviceLine } from '@/utils/computers';
import { did } from './achievements';
import { starting } from './computer';
import { introduce, takeProfile } from './profile';
import { glance, isShown, linkName, newLink, openOn, setLinks, type Link } from './links';
import { agentById, computers, permissionHref, sessionById } from './selectors';

/** A lost connection longer than this is worth saying when it is back. */
const DOWN_WORTH_MS = 8000;

/**
 * Alerts are on: enabled in Settings, and signed in — sign-out promises the
 * user must sign in again to see approvals, so none are posted after it.
 */
const alertsOn = ({ authed, settings: s }: { authed: boolean; settings: Settings }): boolean =>
  authed && s.push && (s.approvalAlerts || s.sessionAlerts);

function agentName(snapshot: Snapshot, id: string): string {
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
async function tell(link: Link, title: string, body: string, url: string, icon: IconName, id?: string): Promise<void> {
  if (AppState.currentState !== 'active') return notify(title, body, url, link.id, id);
  if (isShown(link) && onScreen(url)) return;
  useAppStore.getState().addToast(title, 'default', { detail: body, icon, action: { label: 'Open', run: () => openOn(link.id, url) } });
}

/** one alert per request, so the answer given anywhere can take it away */
const alertId = (link: Link, permissionId: string) => `ask:${link.id}:${permissionId}`;

/** when each turn began, for the ones that started on the computer */
const began = new Map<string, number>();

async function finished(link: Link, before: Snapshot, session: Session): Promise<void> {
  const was = sessionById(before, session.id);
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
  await tell(link, 'Finished', `${session.title} · ${linkName(link, session.hostId)}`, `/session/${session.id}`, 'check');
}

async function asksYou(link: Link, p: PermissionRequest): Promise<void> {
  const { snapshot } = link;
  // ADR-026: the computer answers this one itself; only questions and plans need the person
  if (answersItself(p, sessionById(snapshot, p.sessionId))) return;
  if (AppState.currentState === 'active' && isShown(link) && path === '/approvals') return;
  await tell(
    link,
    `${agentName(snapshot, p.agentId)} on ${linkName(link, p.hostId)} needs you`,
    `${p.title}: ${p.command}`,
    // the tap opens the conversation at its card (ADR-015 §5), else the request
    permissionHref(snapshot, p, link.features.includes(FEATURE_TRANSCRIPT)),
    'shield-check',
    alertId(link, p.id),
  );
}

/** `before`: the snapshot as it was until this message. */
async function handleSideEffect(link: Link, msg: ServerMessage, before: Snapshot): Promise<void> {
  const { authed, settings, computers: known } = useAppStore.getState();
  const push = authed && settings.push;
  const { snapshot } = link;

  if (msg.type === 'permission_requested') {
    if (push && settings.approvalAlerts) await asksYou(link, msg.permission);
    return;
  }

  if (msg.type === 'hello_ack') {
    for (const p of answeredMeanwhile(before, snapshot)) void unnotify(alertId(link, p.id));
    // what happened while the phone could not hear it; an open app shows it already
    if (!push || AppState.currentState === 'active') return;
    if (settings.approvalAlerts) {
      for (const p of missedRequests(before, snapshot).slice(0, 3)) await asksYou(link, p);
    }
    if (settings.sessionAlerts) {
      for (const s of snapshot.sessions) await finished(link, before, s);
    }
    return;
  }

  if (msg.type === 'session_updated') {
    if (push && settings.sessionAlerts) await finished(link, before, msg.session);
    return;
  }

  if (msg.type === 'permission_resolved') {
    const p = msg.permission;
    // answered here, on another phone or on the computer
    void unnotify(alertId(link, p.id));
    recordAudit({
      permissionId: p.id,
      // the history is one list for all computers
      agent: agentName(snapshot, p.agentId) + (known.length > 1 ? ` · ${linkName(link, p.hostId)}` : ''),
      command: p.command,
      decision: p.decision ?? p.status,
      risk: p.risk,
      ts: p.decidedAt ?? Date.now(),
    });
  }
}

/** The computer on screen is there: say so once after pairing, and after an absence the person noticed. */
function greet(link: Link): void {
  const store = useAppStore.getState();
  const downSince = link.away;
  const active = AppState.currentState === 'active';
  if (store.justPaired || (active && downSince !== null && Date.now() - downSince > DOWN_WORTH_MS)) {
    store.setJustPaired(false);
    store.addToast(`Connected to ${linkName(link)}`, 'success', { icon: 'monitor' });
  }
  if (!active) return;
  did({ type: 'connected' });
  if (store.user.name && store.user.photo) did({ type: 'introduced' });
}

/** Everything one message changes. */
function receive(link: Link, msg: ServerMessage): void {
  const before = link.snapshot;
  link.snapshot = applyServerMessage(before, msg);
  if (isShown(link)) queryClient.setQueryData<Snapshot>(STATE_KEY, link.snapshot);
  applyLiveMessage(msg, link.transport);
  const store = useAppStore.getState();
  if (msg.type === 'hello_ack') {
    link.features = msg.features ?? [];
    const all = computers(link.snapshot);
    if (all.length === 1) store.nameComputer(link.id, all[0].name);
    if (isShown(link)) {
      store.setFeatures(link.features);
      if (link.transport.kind !== 'mock') greet(link);
    }
    link.away = null;
    void introduce(link);
  }
  if (msg.type === 'profile') takeProfile(msg);
  store.trackCommand(msg);
  if (link.e2e) glance(link);
  void handleSideEffect(link, msg, before);
}

/**
 * A connection to every saved pairing (real E2E handshake against the code's addresses); without
 * one EXPO_PUBLIC_HOST_WS_URL (loopback dev parity), then the demo.
 */
async function buildLinks(): Promise<Link[]> {
  const old = await adoptOldPairing();
  if (old) useAppStore.getState().addComputer(old, useAppStore.getState().computer);
  const links: Link[] = [];
  for (const { id } of useAppStore.getState().computers) {
    const [token, json] = await Promise.all([readHostToken(id), readPairing(id)]);
    try {
      const cred = parsePairingPayload(json ?? '');
      const onion = cred.endpoints.find(isOnion);
      const transport = createE2eTransport({
        // ordered endpoint list (ADR-011 §2 / S10): every advertised endpoint, in QR
        // order, each carrying this computer's own access token
        endpoints: cred.endpoints.map((u) =>
          token ? `${u}${u.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}` : u,
        ),
        pairing: cred,
        openSocket,
        // the onion address comes last: nearer ways in are faster
        lastOpenTimeoutMs: onion ? ONION_OPEN_TIMEOUT_MS : undefined,
        // the companion replaces the QR's key with a device key at first
        // use; the transport acks only once the keystore holds it
        onRekey: (psk) => rotatePairingPsk(id, cred.deviceId, psk),
      });
      links.push(newLink(id, transport, { e2e: true, onion }));
    } catch {
      // a key that cannot be read must not stop the others
      links.push(newLink(id, createDeadTransport(), { e2e: true }));
    }
  }
  if (links.length) return links;
  const url = hostUrl();
  return [url ? newLink('dev', createWsTransport(url)) : newLink('demo', getTransport())];
}

export function TransportProvider({ children }: { children: ReactNode }) {
  // Rebuilt whenever a credential changes (a computer was added or forgotten).
  const epoch = useAppStore((s) => s.transportEpoch);

  const here = usePathname();
  useEffect(() => {
    path = here;
  }, [here]);

  // a tapped alert opens what it is about, also when it launched the app
  useEffect(() => onNotificationOpen((url, computer) => openOn(computer, url)), []);

  useEffect(() => {
    let disposed = false;
    let links: Link[] = [];
    const cleanups: (() => void)[] = [];
    // ADR-011 §4: the Android foreground service exists only to deliver alerts,
    // so it runs only for a real paired transport, while alerts are on and the
    // notification permission lets them post, and never for a credential the
    // companion refused (section 9). Re-decided whenever any of that changes.
    let canPost = false;
    const reachable = () => links.filter((l) => l.e2e && l.transport.status() !== 'denied');
    const serviceText = () =>
      serviceLine(reachable().map((l) => ({ name: linkName(l), up: l.transport.status() === 'connected' })));
    const syncService = () => {
      if (disposed) return;
      if (!reachable().length || !canPost || !alertsOn(useAppStore.getState())) {
        connectionService.stop();
      } else if (AppState.currentState === 'active') {
        // Android 12+ refuses a background start: the next 'active' retries,
        // which also covers a start the OS refused. A running service only
        // re-posts its notification.
        connectionService.start('Background connection', serviceText());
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
      for (const { transport } of links) {
        const s = transport.status();
        if (s === 'reconnecting' || s === 'connected') transport.connect();
      }
    };
    const network = onNetwork(wake);
    const appState = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      // time spent away is not a lost connection
      useAppStore.getState().restartDown();
      for (const l of links) {
        if (l.downSince !== null) l.downSince = Date.now();
        l.away = l.downSince;
      }
      wake();
      // asks nothing: picks up a permission granted in system settings meanwhile
      void initNotifications(false).then((ok) => {
        canPost = ok;
        syncService();
      });
    });

    const onStatus = (link: Link, s: TransportStatus) => {
      link.downSince = s === 'connected' ? null : (link.downSince ?? Date.now());
      link.away = link.downSince ?? link.away;
      if (isShown(link)) useAppStore.getState().setConnection(s);
      if (!link.e2e) return;
      glance(link);
      const far = link.onion;
      if (far && (s === 'connecting' || s === 'reconnecting')) {
        // on the home network the PC answers well within this time
        setTimeout(() => {
          if (!disposed && link.transport.status() !== 'connected') prepareOnion(far);
        }, 700);
      }
      if (s === 'denied') {
        // the ongoing notification would just vanish: say that alerts stopped
        if (alertsOn(useAppStore.getState()) && AppState.currentState !== 'active') {
          void notify(
            `${starting(linkName(link))} no longer allows this phone`,
            'Its alerts have stopped. Open CHERNOBYL and scan a new code.',
          );
        }
        syncService(); // stops it when no other computer is left
      } else if (s === 'connected' || s === 'reconnecting') {
        // 'handshaking' keeps the current text
        connectionService.update(serviceText());
      }
    };

    void buildLinks().then((built) => {
      if (disposed) return;
      links = built;
      setLinks(links);
      for (const link of links) {
        cleanups.push(link.transport.subscribe((msg) => receive(link, msg)));
        cleanups.push(link.transport.subscribeStatus((s) => onStatus(link, s)));
        link.transport.connect();
      }
      // the permission dialog is shown for a real host only (demo mode never
      // asks); the service waits for the answer
      void initNotifications(links[0].transport.kind !== 'mock').then((ok) => {
        canPost = ok;
        syncService();
      });
    });

    return () => {
      disposed = true;
      appState.remove();
      network?.remove();
      unsubStore();
      cleanups.forEach((off) => off());
      links.forEach((l) => l.transport.close());
      resetTransport();
      // pairing and forgetting rebuild the connections through this cleanup
      connectionService.stop();
    };
  }, [epoch]);

  return <>{children}</>;
}
