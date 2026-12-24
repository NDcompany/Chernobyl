# ADR-025: A message from the phone goes into the PC session itself

**Status:** Accepted 2026-12-24 (owner's report of the first day of real use)
**Relates to:** ADR-015 (T10), ADR-018 (mirror, fork), ADR-022, threat model §3.12

## Context

On the first real day the owner wrote to a session that was working on the PC. The phone forked
it: the message went into a copy, and the session on the PC never saw it. The copy also ran in
Claude Code's `default` mode while the owner's PC sessions run in `auto`, so it asked for 110
approvals where the PC asked for two or three. Sessions that were working showed no Running badge.

What Claude Code allows was tested first (2.1.356, throwaway project):

- A hook can hand text to an open window, but Claude Code labels it as not coming from the user,
  and the model ignored it in one of three runs. Hooks therefore never carry the user's words.
- `--resume <id>` on a session whose window is open but idle works. The turn lands in the same
  session file. The open window does not know about it until it is told.

## Decision

1. **Who is working.** Claude Code keeps one small file per open process
   (`<config>/sessions/<pid>.json`: process id and start time, session id, `busy`, `idle` or
   `waiting`). The companion reads those files every 2 s and checks that the process is alive and
   is the same one. The `.key` files beside them are never opened. A working PC session is listed
   as `running` or `waiting`, with `livePc`.
2. **A plain prompt waits.** While the PC works in a session, a prompt to it is accepted, shown in
   the conversation as waiting, and held in memory (at most 20). When the PC's turn ends, the
   companion resumes the same session and sends it. Forking stays in the protocol and is no longer
   what the phone does for Claude Code. `Agent.live.composer` has `pcQueue` for agents that work
   this way; for the others the phone still offers a copy.
3. **The PC takes over again.** When the window starts a turn in a session the companion had
   resumed, the companion's own process lets go of it.
4. **The window is told.** `--install-hooks` adds a second hook, `UserPromptSubmit`. When the
   person types in the window again, it adds what was said from the phone as context. It adds
   nothing when nothing was said.
5. **Same mode as on the PC.** A continued or forked session runs in the mode its PC session was
   last in, read from the session file. `auto` can come only from there or from `companion.json`
   on the PC. A phone command still cannot choose `auto`, `dontAsk` or `bypassPermissions`, and
   the last two are never taken over from the PC either.

## Consequences

- A held message is lost if the companion stops before it is sent; at the next start its command
  is marked unknown, and the phone says it is not sure the message arrived.
- The open window does not show the phone's turns. Claude knows them from the next prompt on.
- The files in `sessions/` are not documented by Anthropic. When they are missing or look
  different, the companion falls back to ADR-018's rule (a file written in the last 2 minutes).
- In `auto` mode Claude Code's own safety check decides what needs a person, on the phone as on
  the PC.

## Amendment 2026-12-25 (0.3.2)

- **Both at work.** The PC can begin a turn (a scheduled or background prompt) while the phone's turn
  runs in the same session. The phone's turn finishes, the conversation says once that both are
  working and may change the same files, and the companion lets the session go afterwards.
- **Stop and End take back what waits.** A held message is dropped, its bubble says it was not
  sent, and its command ends as `cancelled`. It used to go in after the PC's turn regardless.
