# CHERNOBYL — privacy and data retention

**Applies to:** the desktop companion (`chernobyl-companion.exe`) and the CHERNOBYL phone app.
**Last reviewed:** 2026-12-26 against ADR-034 (several Antigravity accounts, saved on your PC only), ADR-031 (the direct line between phone and PC, and the servers that tell them their own address), ADR-030 (several computers), ADR-029 (your name, picture and theme also show in the Windows app), ADR-028 (sub-agents, tasks, hooks and commands of a session), ADR-027 (accounts and limits), voice input and achievements in the phone app, ADR-024 (reaching the PC over the Tor network, off by default), ADR-025 (messages from the phone go into the PC's own session) and ADR-026 (auto-approval per session: the choice and every approval stay in the companion's journal on your PC).

## The short version

CHERNOBYL is local-only. There is no CHERNOBYL cloud, account, relay, hosted database,
analytics, crash reporting or telemetry. Data moves only between your desktop and your
paired phone, over a connection that is end-to-end encrypted after pairing (ADR-011). Nothing
is sent to us, because there is no "us" server to send it to.

On your home network the two talk directly. Away from home the encrypted connection can pass
through a service you switched on yourself, and it stays encrypted there:

- **The Tor network** (ADR-024, off until you turn it on in the Windows app). Your PC gets a private
  onion address, and your phone reaches it through relays run by volunteers around the world.
  They pass on encrypted data and cannot read it. The first relay sees your internet address and
  that you use Tor, not what for. Your internet provider can see that you use Tor too, and in some
  countries that is restricted. The Tor part keeps its keys and a list of relays in a folder of
  the CHERNOBYL data folder on the PC and in the app's private storage on the phone.
- **The direct line** (ADR-031, part of the same switch). Tor is slow, so once your phone and PC have met there they
  try to talk to each other directly, without anything in between. For that each of them has to know its
  own address on the internet, and asks a public server for it: **Cloudflare**
  (`stun.cloudflare.com`), and **Google** (`stun.l.google.com`) only when Cloudflare does not
  answer. This way of asking is called STUN. That server sees the internet address of your PC or phone and
  the moment it asked. It is not told what for, or with whom you connect, and none of your data goes to it. Their
  own privacy policies apply. Your internet providers can see that your phone and your PC talk to each
  other, never what they say. The PC tells its address only to a phone that is paired. When no
  direct line is possible, everything stays on Tor.
- **ngrok or a VPN such as Tailscale**, if you set one up. Its own privacy policy applies to what it
  sees: when you connect, from which address and how much, never the content.

**Accounts and limits** (ADR-027). When you open that screen, the companion asks each agent program
who is signed in and how much of its limits is used. The answer (email, organisation, plan, percent
used) goes to your paired phone over the encrypted connection. It is not written to the journal or a
log, and no login file is read.

**Several Antigravity accounts** (ADR-034, Windows, only if you save one). The accounts you save are kept
in the Windows Credential Manager under `CHERNOBYL:antigravity:`, encrypted by Windows for your Windows
account, next to Antigravity's own sign-in. To change accounts the companion reads and writes that sign-in,
also in Antigravity's own file where there is one. Your phone gets the names you gave the accounts and which
one is in use, never the sign-in itself. Nothing about them is written to the journal or a log. Like
Antigravity's own sign-in, they can be read by any program that runs as your Windows user. Remove one in the
Windows app's settings, or all of them with `chernobyl-companion.exe --sign-in clear`; uninstalling removes
them when you choose to delete the settings too.

**Sub-agents, tasks, hooks and commands** (ADR-028). While you have a Claude Code session open on your
phone, the companion reads from Claude Code's own files which sub-agents work for it (and what they
said, if you open one), what runs or is planned beside it, and which hooks and commands it has. The
answer goes to your paired phone over the encrypted connection and is not written to the journal or
a log. Of a hook only the program's file name is sent, because its command line can hold a secret.

The agent runtimes you connect (OpenCode, Ollama, Claude Code, Codex, Antigravity, Hermes, Goose,
GitHub Copilot CLI, Crush) keep their own data under
their own policies. CHERNOBYL reads from them on your machine. It does not copy their history
anywhere else.

## What the desktop companion stores

Everything lives in one folder: `%APPDATA%\CHERNOBYL` by default, or `CHERNOBYL_HOME` if set.

| Data | Where | Why | Retention |
|---|---|---|---|
| Config (`companion.json`): host name, adapter list and endpoints, ports, retention limits, and the OpenCode `basicAuth` (`user:pass`) if you set one, **in plaintext** | config file | needed to run | until you edit or delete it |
| Windows app (`app.json`): your folders, agents and options; (`app.log`): when a part started or stopped, up to 512 KB, no session content | data folder | needed to run; helps find a fault | until you edit or delete it |
| Your name, a small copy of your picture and your theme (`profile.json`), as set on your phone, and when you last changed them | data folder | the Windows app shows them, and your other paired phones get them | until you change them on the phone or delete the file |
| Control key (`control.key`): 64 random hex characters, **in plaintext** | data folder | the CLI presents it to the running companion for `--pair` and `--revoke` | until you delete it; a missing key is recreated at the next start |
| Commands received from the phone (the raw command message, status, outcome) | journal `companion.journal` | idempotency: a replayed command returns its original result instead of running twice | newest **5 000** (`retention.commands`); records whose outcome is still unknown are kept until boot reconciliation marks them `unknown` |
| Events sent to clients (session/permission/activity updates) | journal | reconnecting clients resume without gaps | newest **5 000** (`retention.events`) and nothing older than **7 days** (`retention.eventsMaxAgeMs`) |
| Permission approvals (ids, status, revision, timestamps) | journal | fail-closed approval checks | same as events |
| Pairing offers | journal | single-use QR redemption | 5-minute lifetime; the per-device key is stored **DPAPI-protected**, never in plaintext |
| Paired devices (device id, the name or model the phone gives itself, DPAPI-protected key, revoked flag) | journal | authenticate your phone | until revoked and removed |
| Audit log (start/stop, pairing, corruption notices) | journal | an honest operational trail | newest **1 000** entries |
| Backups you create (`--backup`) | the folder you choose: keep it one only you can write, because the `.sha256` sidecar catches corruption, not deliberate edits | restore | until you delete them |

What it does **not** store: the transport token (environment variable only), your agents'
conversation history, or file contents. Live transcripts (prompts, replies, reasoning, tool
input and output, diffs) that a subscribed phone watches are held **in memory only**: redacted
for known secret shapes, size-capped, and dropped an hour after a session ends. They are never
journaled. With Claude Code workspaces configured, the phone can also read past Claude Code
conversations: every session whose folder is inside an allow-listed workspace, including ones
started in a terminal or VS Code. The companion reads them from Claude Code's own files
(`%USERPROFILE%\.claude\projects`) on your PC, only the last 4 MiB of one session at a time and
only when your phone opens it, and redacts and caps them before they leave the PC, the same as
live transcripts. Codex threads work the same way: the companion asks its own `codex app-server`
for the threads Codex keeps under `%USERPROFILE%\.codex` (the 50 newest in allow-listed
workspaces, including ones from the Codex desktop app) and replays a thread's newest 300 items
only when your phone opens it, redacted and capped. Each listed session's title (at most 80 characters, redacted) is part of the
session events the journal keeps. A session that a terminal or VS Code is writing right now
(ADR-018) is followed while your phone has it open: the companion reads only what Claude Code
appends to that file (at most 256 KiB every 750 ms), redacts and caps it like a live transcript,
keeps it in memory only, and stops reading when the phone closes the conversation or the session
goes quiet. If you install the approval hook (`--install-hooks`), Claude Code hands each
permission request of a session in an allow-listed workspace (tool name and input, the folder,
the session id) to the companion on loopback, and it becomes an ordinary permission request on
your phone: journaled like every request, redacted and capped. `--install-hooks` changes your
`%USERPROFILE%\.claude\settings.json` (one hook entry; a copy of the old file is kept as
`settings.json.chernobyl-backup`); `--uninstall-hooks` takes it out again. A second hook entry
(ADR-025) runs when you send a message in a Claude Code window: it reads that session's own file
and tells Claude what was said in it from the phone meanwhile. It sends nothing anywhere else. To
know which sessions are working, the companion reads Claude Code's small status files
(`%USERPROFILE%\.claude\sessions\*.json`: process id, session id, busy or idle) every 2 seconds;
the key files beside them are never opened. A message you send to a session the PC is working in
waits in the companion's memory (at most 20) until that turn ends, then goes into the same session,
in Claude Code's own file. Forking a session makes Claude Code write a new session file next to
the old one, which stays unchanged. OpenCode conversation text used to be republished as journaled activity events;
since ADR-015 step 5 it is not. What you type on the phone is different: a prompt
(`create_session`, `submit_prompt`) and a deny reason (`permission_decision.message`) are part
of the command record, journaled as sent and kept with the newest 5 000 commands. Permission
requests are journaled as before, with their command or patterns and, for an edit, the diff
the runtime shows, redacted and capped. An `mcp_auth_callback` command is journaled with its
callback URL replaced by `<redacted>`, because it carries a one-time authorization code. The
answers to an agent's question (`permission_decision.answers`) are journaled with each value
replaced by `<redacted>`. Photos you attach to a Claude Code prompt (ADR-017; at most 4, about
130 KiB together) travel inside that prompt through the encrypted channel to Claude Code on your
PC, which sends them to Anthropic like any image you paste into Claude Code. The companion does
not store them: the journal keeps only each photo's type with the data replaced by `<redacted>`,
and the live transcript and history show only how many images a prompt had. The phone keeps the
preview only until the prompt is sent. Claude Code itself saves the prompt, images included, in
its own session file under `%USERPROFILE%\.claude\projects`, as it does for terminal sessions.
A model choice and a session name you set on the phone are journaled as sent.
Antigravity (ADR-022): the companion talks to `agy acp` on your PC; agy keeps its conversations in
its own files (`%USERPROFILE%\.gemini\antigravity-cli\conversations`) and sends prompts, and
photos you attach, to Google like any agy session. The companion asks agy for the conversations in
your allow-listed workspaces (their id, folder, title and time) and, when your phone opens one,
has agy replay it; the replay is redacted, capped and kept in memory like a live transcript. A
listed conversation's title is part of the session events the journal keeps. What you call a
session yourself is also kept in `titles-<agent>.json` in the companion's own folder (the last 500), so the name is
still there after a restart. The companion never
writes agy's settings: approvals are answered once, inside the running session.
Hermes, Goose, GitHub Copilot CLI and Crush (ADR-033) work the same way: each keeps its conversations in its own
files and sends prompts to the model provider you chose in it. The companion adds no provider and no account.
Workspace files and git (ADR-016): folder listings, file content,
git status and diffs the phone opens are read on demand, sent only to the asking phone and
never journaled; file content and diffs are redacted for known secret shapes, and `.env*`
files reach the phone with every value masked. The git commands themselves (`git_stage`,
`git_unstage`, `git_commit` with its message, `git_push`, `git_pull`) are journaled like any
command, and a commit, push or pull adds an audit record with the workspace id, the message's
first line and the outcome. The opt-in terminal (ADR-020, off unless `terminal.enabled`): the
command line you run is journaled with its command and kept in a `terminal-run` audit record,
both redacted for known secret shapes; its output is never journaled or stored, it goes only to
the phone that started it (redacted, at most 1 MiB) and lives in that screen until you leave
it. The phone keeps your last 20 command lines per workspace in its local app storage. Two
credentials are stored in plaintext: the OpenCode `basicAuth` in `companion.json` (setup
writes `basicAuthEnv` instead, which names a user environment variable read at start, so the
password never enters the file) and the control key. Only the folder's permissions protect
them. The default `%APPDATA%\CHERNOBYL` is readable by your Windows account and administrators
only, but the files go wherever a copy of the folder goes: a roaming profile, a support bundle,
or a `CHERNOBYL_HOME` on a drive without permissions. Adapter endpoint credentials
(`user:pass@` in a URL) are stripped from logs and error text.

The journal is append-only and is compacted to the live set when it grows past 64 MB and at
shutdown. Appends go to the OS file cache. A crash of the companion loses nothing, but a power
loss can lose the last few records (CONFLICT_REGISTER C15). While it runs, the companion holds
`companion.lock` (an empty file) open so CLI commands never write the journal under it.

**Diagnostics** (`/health`, `/metrics`) are counters and states only, never command payloads
or secrets. They are served on loopback; beyond loopback `/health` requires the token.

## What the phone app stores

| Data | Where | Retention |
|---|---|---|
| Pairing payload (host id, endpoints, device id, per-device key) and the optional token | OS keystore (`expo-secure-store`: Android Keystore-wrapped key, readable by the app while the phone is locked so approval alerts keep working; iOS Keychain, unlocked device only) | until you unpair the host |
| App settings (theme included), onboarding flag, the name you typed | app SQLite database | until the app is uninstalled or data cleared |
| Your picture, if you add one: a cropped copy of the photo you pick. The phone's own photo picker shows your photos; the app gets only the one you choose | the app's private folder | until you change or remove it, or uninstall the app |
| Your approval decisions (permission id, agent, command text, decision, risk, time) | app SQLite database | newest **1 000** |
| Achievements and rank: how many messages, tasks, answers and active days, and when each achievement was reached. No text, no names | app SQLite database | until the app is uninstalled or data cleared |
| Which account each agent uses, the names of the saved ones and how much of its limits is used, while that screen is open | memory | not persisted |
| Sub-agents, tasks, hooks and commands of a session, while it is open | memory | not persisted |
| Live state (sessions, approvals, live transcripts, opened files, git status and diffs) | memory, refreshed from the companion | not persisted |

Your achievements and rank never leave the phone. Your name, a small copy of your picture and your theme
go to your paired computer over the encrypted connection, so CHERNOBYL there can show them (ADR-029).
They go nowhere else.

**Voice.** The microphone button uses the speech recognition of the phone itself (on most Android
phones, Google's). The app asks before the first use and listens only while the button is lit. The
app gets the text, never keeps the sound, and sends nothing until you press Send. Depending on the
phone and its settings, that service may send the sound to its maker to recognise it; its own
privacy policy applies.

The phone shows local notifications for approval requests and finished sessions. There is no
push service (no FCM/APNs), so notification content never leaves the device.

## Deleting your data

- **Revoke a phone:** `chernobyl-companion --revoke <device-id>` (list devices with `--devices`).
  The device can no longer handshake, and a later `--restore` of an older backup keeps the
  revocation.
- **Disconnect on the phone:** Profile, then Your computers, then *Disconnect* at the computer. This deletes
  its pairing key and token from the keystore; other computers stay connected (ADR-030).
- **Erase everything on the desktop:** stop the companion, run `--uninstall-autostart`, and
  delete the CHERNOBYL folder.
- **Erase everything on the phone:** uninstall the app, or clear its storage.

## Changes

This file changes in the same commit as any change to what is stored or for how long.
