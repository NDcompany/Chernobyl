/** What is worth telling the person about (pure, unit-tested). */
import type { PermissionDecision, PermissionRequest, Session, Snapshot } from '@chernobyl/protocol';

const busy = (s?: Pick<Session, 'status'>) => s?.status === 'running' || s?.status === 'waiting';

/** A turn just ended by itself. Stopped by the person is not news. */
export function justFinished(before: Session | undefined, after: Session): boolean {
  return busy(before) && (after.status === 'completed' || after.status === 'idle');
}

/**
 * Someone typing on the computer gets an answer every few seconds and sits right
 * there; a turn this long is one they may have walked away from.
 */
export const PC_TURN_WORTH_MS = 60_000;

/** Requests that arrived while the phone was not connected. */
export function missedRequests(before: Snapshot | undefined, after: Snapshot): PermissionRequest[] {
  const seen = new Set(before?.permissions.map((p) => p.id));
  return after.permissions.filter((p) => p.status === 'pending' && !seen.has(p.id));
}

/** Requests that no longer wait, answered while the phone was not connected. */
export function answeredMeanwhile(before: Snapshot | undefined, after: Snapshot): PermissionRequest[] {
  const open = new Set(after.permissions.filter((p) => p.status === 'pending').map((p) => p.id));
  return (before?.permissions ?? []).filter((p) => p.status === 'pending' && !open.has(p.id));
}

/** The computer answers this one by itself (ADR-026); questions, plans and one-way requests still need the person. */
export function answersItself(p: PermissionRequest, session: Session | undefined): boolean {
  const kind = p.detail?.kind;
  return (
    session?.autoApprove === true &&
    kind !== 'question' &&
    kind !== 'plan' &&
    p.supportedDecisions.includes('approve-once')
  );
}

/** Requests that wait for the person; those the computer answers itself (ADR-026) do not. */
export function waitingCount(s: Snapshot): number {
  return s.permissions.filter(
    (p) => p.status === 'pending' && !answersItself(p, s.sessions.find((x) => x.id === p.sessionId)),
  ).length;
}

export type Outcome = 'Allowed' | 'Denied' | 'Not answered here';

/** The approval history keeps a decision or, when there was none, the request's last status. */
export function outcomeWord(decisionOrStatus: string): Outcome {
  if (/^approve/.test(decisionOrStatus)) return 'Allowed';
  if (/^reject/.test(decisionOrStatus)) return 'Denied';
  return 'Not answered here';
}

/** The message after an answer: what the person just did. */
export function answerWord(decision: PermissionDecision, kind?: string): string {
  if (kind === 'question') return decision === 'reject' ? 'Skipped the question' : 'Answer sent';
  if (kind === 'plan') return decision === 'reject' ? 'Plan sent back' : 'Plan approved';
  if (decision === 'reject') return 'Denied';
  return decision === 'approve-session' ? 'Allowed for this session' : 'Allowed once';
}
