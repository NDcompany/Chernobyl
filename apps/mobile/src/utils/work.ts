/**
 * ADR-028, pure: the words and the order of a session's sub-agents, background
 * tasks, plans and hooks.
 */
import type { SessionWork, WorkAgent, WorkStatus } from '@chernobyl/protocol';
import type { BadgeLook } from './format.ts';

export function workBadge(status: WorkStatus): BadgeLook {
  switch (status) {
    case 'running':
      return { label: 'Live', tone: 'live' };
    case 'done':
      return { label: 'Done', tone: 'quiet' };
    case 'failed':
      return { label: 'Failed', tone: 'bad' };
    case 'stopped':
      return { label: 'Stopped', tone: 'quiet' };
    default:
      return { label: 'Ended', tone: 'quiet' };
  }
}

/** "35 s", "4 min", "1 h 12 min", "2 days". */
export function took(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  return `${Math.floor(h / 24)} days`;
}

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** "2 sub-agents and 1 task working"; undefined when nothing runs. */
export function workingLine(w: Pick<SessionWork, 'agents' | 'tasks'> | undefined): string | undefined {
  const count = (list: { status: WorkStatus }[]) => list.filter((x) => x.status === 'running').length;
  const agents = w ? count(w.agents) : 0;
  const tasks = w ? count(w.tasks) : 0;
  const parts = [agents ? many(agents, 'sub-agent') : '', tasks ? many(tasks, 'task') : ''].filter(Boolean);
  return parts.length ? `${parts.join(' and ')} working` : undefined;
}

export interface TreeRow {
  agent: WorkAgent;
  depth: number;
}

/**
 * The map: each sub-agent right under the one that started it. A family with
 * somebody at work comes first, then the newest. A parent that is not in the
 * list (the computer sends the newest only) leaves its children at the top.
 */
export function agentTree(agents: WorkAgent[]): TreeRow[] {
  const ids = new Set(agents.map((a) => a.id));
  const under = new Map<string | undefined, WorkAgent[]>();
  for (const a of agents) {
    const parent = a.parentId && a.parentId !== a.id && ids.has(a.parentId) ? a.parentId : undefined;
    under.set(parent, [...(under.get(parent) ?? []), a]);
  }
  const seen = new Set<string>();
  const works = (a: WorkAgent, path: Set<string> = new Set()): boolean =>
    a.status === 'running' ||
    (!path.has(a.id) && (under.get(a.id) ?? []).some((c) => works(c, new Set([...path, a.id]))));
  const rows: TreeRow[] = [];
  const walk = (list: WorkAgent[], depth: number) => {
    const order = list
      .map((a) => ({ a, at: works(a) ? 1 : 0 }))
      .sort((x, y) => y.at - x.at || y.a.startedAt - x.a.startedAt);
    for (const { a } of order) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      rows.push({ agent: a, depth });
      walk(under.get(a.id) ?? [], depth + 1);
    }
  };
  walk(under.get(undefined) ?? [], 0);
  // two that name each other as parent hang under nothing: still shown
  walk(agents.filter((a) => !seen.has(a.id)), 0);
  return rows;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');
const and = (list: string[]) =>
  list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;

/** `4,10` as numbers inside [min, max]; undefined for anything else. */
function numbers(field: string, min: number, max: number): number[] | undefined {
  const list = field.split(',').map((x) => (/^\d{1,2}$/.test(x) ? Number(x) : NaN));
  return list.every((n) => n >= min && n <= max) ? list : undefined;
}

/**
 * A cron line in words, for the shapes people and agents write. Anything else is
 * shown as it is: a wrong sentence would be worse than a technical one.
 */
export function cronWords(cron: string): string {
  const raw = `Timetable ${cron}`;
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) return raw;
  const [m, h, dom, mon, dow] = f as [string, string, string, string, string];
  const everyDay = dom === '*' && mon === '*' && dow === '*';
  const stepM = /^\*\/(\d{1,2})$/.exec(m);
  if (stepM && h === '*' && everyDay) {
    const n = Number(stepM[1]);
    return n === 1 ? 'Every minute' : 60 % n === 0 ? `Every ${n} minutes` : raw;
  }
  if (m === '*' && h === '*' && everyDay) return 'Every minute';
  const minutes = numbers(m, 0, 59);
  if (!minutes) return raw;
  const past = and(minutes.map((x) => `:${two(x)}`));
  if (h === '*' && everyDay) return `Every hour at ${past}`;
  const stepH = /^\*\/(\d{1,2})$/.exec(h);
  if (stepH && everyDay) {
    const n = Number(stepH[1]);
    return n === 1 ? `Every hour at ${past}` : 24 % n === 0 ? `Every ${n} hours at ${past}` : raw;
  }
  const hours = numbers(h, 0, 23);
  if (!hours) return raw;
  const at = and(hours.flatMap((x) => minutes.map((y) => `${two(x)}:${two(y)}`)));
  if (everyDay) return `Every day at ${at}`;
  if (dom === '*' && mon === '*') {
    if (dow === '1-5') return `Monday to Friday at ${at}`;
    const days = numbers(dow, 0, 7);
    return days ? `Every ${and(days.map((d) => DAYS[d % 7]!))} at ${at}` : raw;
  }
  const days = numbers(dom, 1, 31);
  const months = numbers(mon, 1, 12);
  if (dow === '*' && days?.length === 1 && months?.length === 1) return `${days[0]} ${MONTHS[months[0]! - 1]} at ${at}`;
  return raw;
}

const HOOK_WORDS: Record<string, string> = {
  PreToolUse: 'Before it uses a tool',
  PostToolUse: 'After it used a tool',
  PostToolUseFailure: 'After a tool failed',
  PermissionRequest: 'When it asks for permission',
  UserPromptSubmit: 'When you send a message',
  UserPromptExpansion: 'When you use a command',
  Notification: 'When it notifies you',
  Stop: 'When it finishes an answer',
  SubagentStart: 'When a sub-agent starts',
  SubagentStop: 'When a sub-agent finishes',
  PreCompact: 'Before it shortens the conversation',
  PostCompact: 'After it shortened the conversation',
  SessionStart: 'When a session starts',
  SessionEnd: 'When a session ends',
};

export const hookWhen = (event: string): string => HOOK_WORDS[event] ?? event;

export const hookFrom = (from: string): string =>
  from === 'user' ? 'Your own' : from === 'project' ? 'This project' : from;
