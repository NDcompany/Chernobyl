/**
 * ADR-027 wording for the accounts and limits (pure, unit-tested): what is left
 * of a limit and when it starts again.
 */
import type { AgentAccount } from '@chernobyl/protocol';

export type Limit = AgentAccount['limits'][number];

/** Percent left, 0 to 100. */
export function percentLeft(limit: Pick<Limit, 'usedPercent'>): number {
  return Math.max(0, Math.min(100, Math.round(100 - limit.usedPercent)));
}

/** Little left is a warning, almost nothing an error. */
export function limitTone(left: number): 'neutral' | 'warning' | 'error' {
  return left <= 5 ? 'error' : left <= 20 ? 'warning' : 'neutral';
}

const two = (n: number) => String(n).padStart(2, '0');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Full again in 2 h 10 min", "Full again Tue 14:30", "Full again 3 Jan" (the phone's time zone). */
export function resetText(resetsAt: number | undefined, now: number): string {
  if (resetsAt === undefined) return '';
  const min = Math.ceil((resetsAt - now) / 60_000);
  if (min <= 0) return 'Full again now';
  if (min < 60) return `Full again in ${min} min`;
  if (min < 24 * 60) {
    const rest = min % 60;
    return `Full again in ${Math.floor(min / 60)} h${rest ? ` ${rest} min` : ''}`;
  }
  const d = new Date(resetsAt);
  return min < 7 * 24 * 60
    ? `Full again ${DAYS[d.getDay()]} ${two(d.getHours())}:${two(d.getMinutes())}`
    : `Full again ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** The limit that stops the work first. */
export function tightest(limits: readonly Limit[]): Limit | undefined {
  return limits.reduce<Limit | undefined>((low, l) => (!low || l.usedPercent > low.usedPercent ? l : low), undefined);
}
