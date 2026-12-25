/**
 * Protocol constants and small shared helpers (dependency-free, platform-neutral).
 */

/** Protocol version. Bumped to 2 for the command lifecycle + native permissions. */
export const PROTOCOL_VERSION = 2 as const;

/** ADR-015: `hello_ack.features` entry for the live transcript extension (still v2). */
export const FEATURE_TRANSCRIPT = 'transcript.v1';

/** ADR-016: `hello_ack.features` entry for workspace files and git (still v2). */
export const FEATURE_WORKSPACE = 'workspace.v1';

/** ADR-020: `hello_ack.features` entry for the opt-in one-shot terminal (still v2). */
export const FEATURE_TERMINAL = 'terminal.v1';

/** ADR-026: `hello_ack.features` entry for the per-session auto-approval switch (still v2). */
export const FEATURE_AUTO_APPROVE = 'auto-approve.v1';

/** ADR-027: `hello_ack.features` entry for the agent programs' accounts and limits (still v2). */
export const FEATURE_ACCOUNTS = 'accounts.v1';

/** ADR-028: `hello_ack.features` entry for what works for a session (still v2). */
export const FEATURE_WORK = 'work.v1';

/** ADR-029: `hello_ack.features` entry for the person's name, picture and theme (still v2). */
export const FEATURE_PROFILE = 'profile.v1';

/** ADR-029: the most base64 characters of a picture in `profile_set` (a 192 px JPEG is about 15,000). */
export const PROFILE_PICTURE_MAX = 60_000;

/** Permission requests older than this are stale and must not be decided on. */
export const PERMISSION_TTL_MS = 2 * 60_000;

/** Heartbeat cadence; a connection with 3 missed beats is considered dead. */
export const HEARTBEAT_MS = 15_000;
export const HEARTBEAT_MISS_LIMIT = 3;

let seq = 0;
/** Monotonic-ish id generator; host and client prefix with their scope. */
export function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}_${Date.now().toString(36)}${seq.toString(36)}`;
}

interface Unrefable {
  unref?: () => void;
}

/** unref a timer when the platform has one (Node), no-op elsewhere (RN). */
export function unrefTimer(timer: unknown): void {
  (timer as Unrefable | null | undefined)?.unref?.();
}

/** True when a pending request has passed its deadline. */
export function isStalePermission(
  p: { status: string; expiresAt: number },
  now: number = Date.now(),
): boolean {
  return p.status === 'pending' && now >= p.expiresAt;
}
