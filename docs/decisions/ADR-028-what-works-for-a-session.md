# ADR-028: Sub-agents, tasks, hooks and commands of a session

**Status:** Accepted 2026-12-25 (owner's request)
**Relates to:** ADR-011 (E2E session), ADR-015 (live runtimes), ADR-017 (composer), ADR-018 (PC sessions), PRIVACY.md

## Context

A session is more than its conversation. It gives work to sub-agents, keeps commands running in the
background, plans messages for later, and runs hooks. Claude Code's own editor extension shows these;
the phone showed only the conversation, so a session with ten sub-agents at work looked idle.

## Decision

1. **`work_read { sessionId, agentId? }`**, advertised as `work.v1`, and per agent as `'work'` in
   `Agent.live.composer`. The ack says the question was taken. `work_result` brings the session's
   sub-agents (who started whom, what they do, how long, how they ended), its background tasks, its
   planned messages, its hooks and its commands; with `agentId` it brings that sub-agent's
   conversation, in the transcript items of ADR-015.
2. **Read from what Claude Code already writes on the computer:** the sub-agents' own files beside
   the session file, the last 32 MB of the session file, and the settings of the person, the project
   and the enabled plugins. Nothing is started and no prompt is sent. It works for a session started
   on the phone and for one started at the computer.
3. **Read only.** The phone can look at a sub-agent or a task. It cannot stop one or write to it.
4. **A hook shows its program's file name, never its command line,** which can hold a key or a token.
5. **Only to the phone that asked, inside its encrypted session.** Nothing is journaled, logged or
   stored. Reading has its own thread and at most 4 questions may wait. Hooks and commands are
   remembered for 5 minutes, because finding them means opening hundreds of small files.
6. **The phone asks only while it shows it:** every 5 seconds on the page, every 20 in the
   conversation. An older companion is told to update, and the menu entry stays away.

## Consequences

- These files are not documented for others to use. A record the reader does not know is skipped.
- At most 200 sub-agents are sent, the newest first, with the full count beside them.
- A task or a plan that began before the last 32 MB of a very long session is not listed.
- Codex, OpenCode and Antigravity do not offer it yet.

**Verified** 2026-12-25 on a real session of 695 MB with 535 sub-agents (`real_session`, ignored by
default): the first answer took 11 s while Windows read about 800 files cold, later ones 250 ms.
