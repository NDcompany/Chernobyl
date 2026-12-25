# The ACP agents, as seen

Checked on Windows 10, 2026-12-25, against a local model (Qwen3.5 4B on llama.cpp), each in an empty home
folder. Downloads were compared with GitHub's own digests. The live test creates a session, approves a command,
follows up, interrupts a running command and resumes in a new process. All four passed it.

| | Hermes 1.1.1 | Goose 1.64.0 | Copilot CLI 1.0.129 | Crush 1.2.1 |
| --- | --- | --- | --- | --- |
| Starts with | `hermes acp` | `goose acp` | `copilot --acp` | `crush acp --normal` |
| First session | 32 s, then 10 s | 21 s | 28 s | 10 s |
| `session/resume` | yes | no, `load` | no, `load` | yes |
| Default mode | edits ask | `auto`: approves everything | asks | asks, unless its settings say not to |
| Kept asking by | `HERMES_YOLO_MODE=0` | `GOOSE_MODE=approve` | `COPILOT_ALLOW_ALL=false` | `--normal` |
| Tool kind in a request | `execute`, `edit` | `other` for a command | `execute` | missing |
| Token counts | yes | yes | yes | none |
| Interrupt | 1.4 s | 0.1 s | 0.3 s | 0.2 s |

- **Hermes** starts a background gateway of its own for ACP (`gateway run --idle-exit`), which outlives the session.
  Environment variables reach that gateway only when we are the one that starts it. Its ACP package is an
  extra: without it `hermes acp` exits and says which package is missing. A command under an
  `approvals.tools` rule is asked as `terminal {"command": "..."}`.
- **Goose** gives models and modes as `configOptions`, category `model` and `mode`.
- **Copilot** unpacks itself on its first run. Its commands include `allow-all`, `autopilot` and `permissions`.
- **Crush** needs a provider in its settings and says so plainly when there is none.

## Checking a new one

1. Install it and set it up in a terminal, best with an empty home folder and a local model.
2. Send `initialize` and `session/new` by hand and read the modes and capabilities. Find every way it can skip
   approvals: flags, environment, settings, slash commands.
3. Add its row in `acp_agents.rs`.
4. Run `LIVE_KIND=<kind> LIVE_BINARY=<full path> cargo test acp_live -- --ignored --nocapture`.
5. Ask it to write a file and to delete a folder. Both must reach the phone, or the documents must say they don't.
