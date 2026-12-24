/**
 * Achievements and ranks (pure, unit-tested), counted on this phone from what the
 * person really did with a real computer; the demo counts nothing. Answering a
 * request counts the same whether it was allowed or denied: nothing here may
 * reward pressing Allow.
 */
export interface Stats {
  prompts: number;
  sessions: number;
  answers: number;
  denials: number;
  voice: number;
  reviews: number;
  night: number;
  /** days with something done, and the run of days in a row */
  days: number;
  streak: number;
  bestStreak: number;
  /** the last active day, `2026-12-25` in the phone's time zone */
  lastDay: string;
  /** agent kinds a message went to */
  kinds: string[];
  connected: boolean;
  introduced: boolean;
  /** achievement id → when */
  earned: Record<string, number>;
}

export const NO_STATS: Stats = {
  prompts: 0,
  sessions: 0,
  answers: 0,
  denials: 0,
  voice: 0,
  reviews: 0,
  night: 0,
  days: 0,
  streak: 0,
  bestStreak: 0,
  lastDay: '',
  kinds: [],
  connected: false,
  introduced: false,
  earned: {},
};

export type Did =
  | { type: 'connected' }
  | { type: 'introduced' }
  | { type: 'prompt'; kind?: string }
  | { type: 'session'; kind?: string }
  | { type: 'answer'; denied: boolean }
  | { type: 'voice' }
  | { type: 'review' };

export interface Achievement {
  id: string;
  title: string;
  how: string;
  goal: number;
  count: (s: Stats) => number;
}

const flag = (b: boolean) => (b ? 1 : 0);

export const ACHIEVEMENTS: readonly Achievement[] = [
  { id: 'contact', title: 'First contact', how: 'Connect a computer', goal: 1, count: (s) => flag(s.connected) },
  { id: 'hello', title: 'Hello, it’s me', how: 'Add your name and a picture', goal: 1, count: (s) => flag(s.introduced) },
  { id: 'words', title: 'First words', how: 'Send a message to an agent', goal: 1, count: (s) => s.prompts },
  { id: 'kickoff', title: 'Kick-off', how: 'Start a task from the phone', goal: 1, count: (s) => s.sessions },
  { id: 'aloud', title: 'Out loud', how: 'Send a message by voice', goal: 1, count: (s) => s.voice },
  { id: 'no', title: 'Not on my watch', how: 'Deny a request', goal: 1, count: (s) => s.denials },
  { id: 'eye', title: 'Second pair of eyes', how: 'Look at the changes an agent made', goal: 1, count: (s) => s.reviews },
  { id: 'crew', title: 'Full crew', how: 'Work with 3 different agents', goal: 3, count: (s) => s.kinds.length },
  { id: 'night', title: 'Night shift', how: 'Send a message between midnight and 5:00', goal: 1, count: (s) => s.night },
  { id: 'gate10', title: 'Gatekeeper', how: 'Answer 10 requests', goal: 10, count: (s) => s.answers },
  { id: 'gate100', title: 'Head of security', how: 'Answer 100 requests', goal: 100, count: (s) => s.answers },
  { id: 'tasks10', title: 'Taskmaster', how: 'Start 10 tasks', goal: 10, count: (s) => s.sessions },
  { id: 'msg100', title: 'Good talk', how: 'Send 100 messages', goal: 100, count: (s) => s.prompts },
  { id: 'msg1000', title: 'Thousand words', how: 'Send 1,000 messages', goal: 1000, count: (s) => s.prompts },
  { id: 'run3', title: 'On a roll', how: 'Use the app 3 days in a row', goal: 3, count: (s) => s.bestStreak },
  { id: 'run7', title: 'Whole week', how: 'Use the app 7 days in a row', goal: 7, count: (s) => s.bestStreak },
  { id: 'run30', title: 'Part of the day', how: 'Use the app 30 days in a row', goal: 30, count: (s) => s.bestStreak },
];

/** Lowest first. */
export const RANKS: readonly { name: string; from: number }[] = [
  { name: 'Newcomer', from: 0 },
  { name: 'Operator', from: 60 },
  { name: 'Dispatcher', from: 250 },
  { name: 'Navigator', from: 700 },
  { name: 'Commander', from: 1800 },
  { name: 'Legend', from: 5000 },
];

export function points(s: Stats): number {
  return s.prompts * 2 + s.sessions * 5 + s.answers + s.days * 10 + Object.keys(s.earned).length * 25;
}

export interface Rank {
  name: string;
  level: number;
  points: number;
  /** what is still missing for the next one; undefined at the top */
  next?: { name: string; missing: number };
  /** 0 to 100 on the way to the next */
  progress: number;
}

export function rankOf(s: Stats): Rank {
  const p = points(s);
  const level = RANKS.findLastIndex((r) => p >= r.from);
  const next = RANKS[level + 1];
  const from = RANKS[level].from;
  return {
    name: RANKS[level].name,
    level: level + 1,
    points: p,
    next: next && { name: next.name, missing: next.from - p },
    progress: next ? Math.round(((p - from) / (next.from - from)) * 100) : 100,
  };
}

const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Counts what was done; `earned` are the achievements this one completed. */
export function count(before: Stats, did: Did, now: Date): { stats: Stats; earned: Achievement[] } {
  const s: Stats = { ...before, earned: { ...before.earned } };
  const today = dayKey(now);
  if (s.lastDay !== today) {
    const yesterday = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
    s.streak = s.lastDay === yesterday ? s.streak + 1 : 1;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    s.days += 1;
    s.lastDay = today;
  }
  if ((did.type === 'prompt' || did.type === 'session') && did.kind && !s.kinds.includes(did.kind)) {
    s.kinds = [...s.kinds, did.kind];
  }
  switch (did.type) {
    case 'connected':
      s.connected = true;
      break;
    case 'introduced':
      s.introduced = true;
      break;
    case 'prompt':
      s.prompts += 1;
      if (now.getHours() < 5) s.night += 1;
      break;
    case 'session':
      s.sessions += 1;
      break;
    case 'answer':
      s.answers += 1;
      if (did.denied) s.denials += 1;
      break;
    case 'voice':
      s.voice += 1;
      break;
    case 'review':
      s.reviews += 1;
      break;
  }
  const earned = ACHIEVEMENTS.filter((a) => !(a.id in s.earned) && a.count(s) >= a.goal);
  for (const a of earned) s.earned[a.id] = now.getTime();
  return { stats: s, earned };
}
