# ADR-033: One adapter for every agent that speaks ACP

**Status:** Accepted 2026-12-25 (owner's request: "one stop solution" for the agents on a computer)
**Relates to:** ADR-015 (live sessions, T1-T11), ADR-022 (Antigravity), ADR-026 (auto-approval)

## Context

Hermes, Goose, GitHub Copilot CLI and Crush all speak the Agent Client Protocol, the one the companion
already uses for Antigravity (`agy acp`). A runtime per agent would be the same client four more times.

## Decision

1. **`agy.rs` and `agy_runtime.rs` are the client for all of them.** What differs is one row in
   `acp_agents.rs`: how it starts, where its installer puts it, its modes, and how it is kept asking.
2. **What an agent can do is read from its own `initialize` answer**, never assumed: resume or load,
   list, close, images. An agent with no `session/resume` gets `session/load` with the replay muted.
3. **It must be in a mode that asks.** The row sets the environment and arguments that force it (`GOOSE_MODE=approve`,
   `crush acp --normal`, `COPILOT_ALLOW_ALL=false`, `HERMES_YOLO_MODE=0`). A session that opens in a
   mode the row does not list is moved to the asking one before its first prompt; when that is refused
   the prompt fails. Slash commands that switch approvals off are not offered, and refused when typed.
4. **An approval is rated by what the tool would do.** Goose calls a command "other" and Crush leaves the
   kind out, which showed a command as low risk. Anything with a command line is a command, high risk.
   The card shows the agent's exact text, never a shortened one.
5. **Only once.** "Always allow" options never reach the phone, as in ADR-022.
6. **A first start may take 90 seconds** (Hermes 32 s, Copilot 20 s). `create_session` is answered from its
   own thread, so the connection keeps answering pings, and the phones wait 100 s for that one answer.

## What each agent asks about is its own decision

The companion answers the questions an agent asks. It does not decide which ones are asked.

| Agent | Asks for | Does not ask for |
| --- | --- | --- |
| Goose | tools, in its `approve` mode | what its own permission list allows |
| Copilot | commands and edits | what its own rules allow |
| Crush | commands and edits | a short list of read-only commands (`hostname`), and `allowed_tools` in its settings |
| Hermes | file edits | **most commands**: its "smart" approval lets a model approve even `rm -rf` on a folder |

Hermes over ACP offers no setting for this, only its own configuration does. We do not write another
program's settings, so the phone says it when Hermes is picked, with the command that changes it:
`hermes config set approvals.tools.terminal ask`. With that set, every command came to the phone.

## Consequences

- A new ACP agent is a row, a sprite and a live run (`docs/reverse-engineering/acp-agents.md`).
- An agent's update can change its modes. Then its sessions refuse to start a turn rather than run unasked.
- OpenClaw speaks ACP too, but through a gateway of its own that must be set up first. Not included.
