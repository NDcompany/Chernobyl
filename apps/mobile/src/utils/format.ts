/** Display formatting shared across screens. */
import type { AgentState, HostStatus, PermissionRisk, Session } from '@chernobyl/protocol';
import type { TransportStatus } from '@chernobyl/e2e';
import type { Tone } from '@/ui/primitives';

export function relativeTime(ts: number, now: number): string {
  const d = Math.max(0, now - ts);
  if (d < 45_000) return 'just now';
  if (d < 90_000) return '1 min ago';
  const m = Math.floor(d / 60_000);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.floor(h / 24);
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

export function countdown(expiresAt: number, now: number): string {
  const left = expiresAt - now;
  if (left <= 0) return 'Expired';
  const total = Math.ceil(left / 1000);
  if (total < 60) return `Expires in ${total} s`;
  const m = Math.floor(total / 60);
  if (m >= 60) return `Expires in ${Math.floor(m / 60)} h`;
  const s = total % 60;
  return `Expires in ${m}:${String(s).padStart(2, '0')}`;
}

export function transportTone(status: TransportStatus): Tone {
  switch (status) {
    case 'connected':
      return 'success';
    case 'connecting':
    case 'handshaking':
    case 'reconnecting':
      return 'warning';
    case 'denied':
      return 'error';
    default:
      return 'neutral';
  }
}

export function transportStatusLabel(status: TransportStatus): string {
  switch (status) {
    case 'connected':
      return 'Connected';
    case 'connecting':
      return 'Connecting…';
    case 'handshaking':
      return 'Connecting…';
    case 'reconnecting':
      return 'Reconnecting…';
    case 'denied':
      return 'Not allowed';
    default:
      return 'Offline';
  }
}

/* One badge, four tones, one set of words (`Badge` in `@/ui/primitives`). */

export type BadgeTone = 'live' | 'attention' | 'bad' | 'quiet';
export interface BadgeLook {
  label: string;
  tone?: BadgeTone;
}

/** Working is "Live" wherever the work was started; a session that is just there has no badge. */
export function sessionBadge(s: Pick<Session, 'status' | 'livePc'>): BadgeLook | null {
  if (s.status === 'waiting') return { label: 'Needs you', tone: 'attention' };
  if (s.status === 'running' || s.livePc) return { label: 'Live', tone: 'live' };
  if (s.status === 'interrupted') return { label: 'Stopped' };
  if (s.status === 'completed') return { label: 'Done' };
  return null;
}

/** An agent: `needsYou` when one of its sessions waits for an answer. */
export function agentBadge(state: AgentState, needsYou = false): BadgeLook {
  if (needsYou) return { label: 'Needs you', tone: 'attention' };
  if (state === 'busy') return { label: 'Live', tone: 'live' };
  if (state === 'offline') return { label: 'Offline' };
  return { label: 'Ready' };
}

export function riskBadge(risk: PermissionRisk): BadgeLook {
  if (risk === 'high') return { label: 'High risk', tone: 'bad' };
  if (risk === 'medium') return { label: 'Medium risk', tone: 'attention' };
  return { label: 'Low risk' };
}

/** `connected` is this phone's own connection: without it the last word about a computer is old. */
export function hostBadge(status: HostStatus, connected: boolean): BadgeLook {
  if (connected && status === 'connected') return { label: 'Connected', tone: 'live' };
  if (status === 'connecting') return { label: 'Connecting', tone: 'attention' };
  return { label: 'Not connected' };
}

/** The same for a paired computer, from its connection. */
export function linkBadge(status: TransportStatus | undefined): BadgeLook {
  if (status === 'connected') return { label: 'Connected', tone: 'live' };
  if (status === 'denied') return { label: 'Not allowed', tone: 'bad' };
  return { label: 'Connecting', tone: 'attention' };
}

/** The last folder of a path: the full one is in the way on a phone. */
export function folderName(path: string): string {
  return path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;
}

/** Lets a long path wrap at its slashes instead of after "G:"; for showing only, never for copying. */
export function wrapPath(path: string): string {
  return path.replace(/[\\/](?=[^\\/])/g, '$&\u200b');
}

/** The computer sends `windows`; people read Windows. */
export function platformName(platform: string): string {
  return { windows: 'Windows', linux: 'Linux', macos: 'macOS', darwin: 'macOS' }[platform] ?? platform;
}

/** "Ada Lovelace" is AL, "ada" is A, nothing is ''. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const ends = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return ends.map((w) => [...w][0].toUpperCase()).join('');
}

export function agentKindLabel(kind: string): string {
  switch (kind) {
    case 'claude-code':
      return 'Claude Code';
    case 'opencode':
      return 'OpenCode';
    case 'codex':
      return 'Codex';
    case 'antigravity':
      return 'Antigravity';
    case 'hermes':
      return 'Hermes';
    case 'goose':
      return 'Goose';
    case 'copilot':
      return 'Copilot';
    case 'crush':
      return 'Crush';
    case 'browser':
      return 'Browser automation';
    case 'local':
      return 'Local agent';
    default:
      return 'Custom agent';
  }
}

/** "samsung" and "SM-T531" as "Samsung SM-T531"; a model that already names its maker stays as it is. */
export function deviceName(maker = '', model = ''): string {
  const [a, b] = [maker.trim(), model.trim()];
  const s = (b.toLowerCase().startsWith(a.toLowerCase()) ? b : `${a} ${b}`)
    .replace(/[^ -~]/g, '')
    .replace(/ +/g, ' ')
    .trim()
    .slice(0, 60)
    .trim();
  return s && s[0].toUpperCase() + s.slice(1);
}
