# ADR-027: Accounts and limits of each agent

**Status:** Accepted 2026-12-25 (owner's request)
**Relates to:** ADR-011 (E2E session), ADR-015 (live runtimes), PRIVACY.md

## Context

The owner wants to see, on the phone, which account each agent is signed in to and how much of its
5-hour, weekly or monthly limit is used, the way Claude Code's own VS Code extension shows it.

## Decision

1. **The program is asked, its files are not read.** The companion starts a short-lived child of the
   agent's own program and asks what the vendor's editor extension asks: Claude Code `initialize`
   and `get_usage`, Codex `account/read` and `account/rateLimits/read`, Antigravity
   `agy usage --json`. No login file is opened, no prompt is sent, no session is made.
2. **`accounts_read { refresh? }`**, advertised as `accounts.v1`. The ack says the question was
   taken; `accounts_result` brings one entry per agent program: email, organisation and plan where
   the program names them, and its limits (label, percent used, when it starts again), or the reason
   there is no answer.
3. **Only to a paired phone, inside its encrypted session.** A connection without one is refused.
   Nothing is journaled, logged or stored. The companion keeps the last answer in memory for a
   minute, and asks the programs again at most every 10 seconds however often the phone refreshes.
4. **What is unknown stays unknown.** A program that names no account shows none, and one without
   limits shows none. The phone never estimates.

## Consequences

- A question takes 2 to 4 seconds, because the program starts cold.
- These calls are not documented by the vendors for others to use. When one changes, that agent's
  entry says it could not be read and the rest go on.
- OpenCode and local models have no account of this kind and are left out.

**Verified** 2026-12-25 with the owner's real accounts (`live_accounts`, ignored by default): Claude
Code 2.1.356 (plan and three limits), Codex (plan and one limit), agy (one limit, no account).
