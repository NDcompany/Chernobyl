# ADR-026: Auto-approval, one session at a time

**Status:** Accepted 2026-12-25 (owner's request after the second day of real use)
**Relates to:** ADR-015 (T4), ADR-018 (PC sessions), ADR-025 (modes), threat model §3.12

## Context

A person who runs several agents from a phone gets the same question dozens of times an hour.
Claude Code's own ways to stop asking (`bypassPermissions`, `dontAsk`, `auto`) stay out of the
phone's reach: they switch off the runtime's checks for everything, plans and questions included,
and leave nothing behind that shows what was allowed.

## Decision

1. **A switch per session.** `set_auto_approve { sessionId, on }`, advertised as
   `auto-approve.v1`. Off by default. The phone asks once more before it turns on; turning off
   needs no question. The session carries `autoApprove: true` while it is on, and its header says
   "approving everything".
2. **The companion answers, not the runtime.** For a switched-on session the companion gives the
   answer a tap would give: "approve once", through the same checks, the same journal record and
   the same runtime call. It never picks an option that saves a rule, and it changes no permission
   mode and no settings file. Works for every agent that asks through CHERNOBYL.
3. **Questions and plans still go to the person.** They ask for a decision, not for permission.
   So does a request that only offers a permanent rule.
4. **PC sessions too.** With the approval hook installed, a request from a session open in a
   terminal or VS Code is answered the same way, also while no phone is connected.
5. **It lasts until switched off**, across restarts of the companion and the PC, because the
   owner may be far from the PC. Switching it is audited (`auto-approve`), and every approval
   given this way is in the journal with a command id that starts with `auto-`.

## Consequences

- An agent in such a session can run any command it could run after a tap: delete files, push,
  spend money through a tool that is signed in. The phone says so before it is switched on.
- An agent started by the agent decides by its own rules. `agy` run by Claude in a terminal
  refuses what its own settings do not allow; this switch covers the command that starts it.
- A request the runtime refuses is tried once and then waits for the person.
