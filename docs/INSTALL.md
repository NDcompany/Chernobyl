# Install & verify (ADR-007)

CHERNOBYL ships the companion as an **unsigned binary with published SHA-256
checksums** (ADR-007). There is no code-signing certificate yet, so this document
is the operator's install + verify + troubleshooting guide — a Phase 8 exit
criterion.

## Windows, the easy way

1. Download `CHERNOBYL-Setup.exe` from the latest release and open it. Windows may say
   "Windows protected your PC", because the file is not signed: click **More info**, then
   **Run anyway**.
2. Add the folders your projects are in, check the agents you use and press **Continue**.
3. On your phone, install CHERNOBYL, tap **Connect your computer** and scan the code.

You do this once. CHERNOBYL then sits next to the clock, starts when you sign in to Windows,
starts its parts again if one crashes, and keeps the PC from going to sleep on its idle timer
(you can turn that off in **Settings**). The phone cannot reach a PC that is shut down, offline,
or put to sleep with the lid or the Sleep button.

- **Away from home:** open **Settings** in CHERNOBYL on the PC, turn on **Use it away from home**, then
  scan a new code with your phone. It uses the Tor network, is free and needs no account. The first
  connection takes up to half a minute. If you have a free ngrok account, enter your ngrok address
  there as well: it is faster, and the phone uses whichever answers first.
- **A lost phone:** open CHERNOBYL on the PC and press **Remove** next to it.
- **Remove CHERNOBYL:** Windows Settings > Apps > CHERNOBYL > Uninstall.
- It takes over a setup made with `scripts/setup-windows.ps1`. Phones paired before stay paired.

Build it yourself with `apps\windows\build.ps1` after the companion (ADR-023). The rest of this
page is for people who want to run the parts by hand.

## What you get

One zero-dependency binary: `services/companion-rs/target/release/chernobyl-companion.exe`
(Windows). Releases are for Windows only; nothing is built or tested on Linux or macOS. It is the protocol-v2 WebSocket
server + pairing/E2E layer + adapters + loopback diagnostics.

## Build

```powershell
cargo build --release --manifest-path services/companion-rs/Cargo.toml
```

### The Android app (APK)

You need JDK 17 (`JAVA_HOME`) and the Android SDK (`ANDROID_HOME`) with platform 36,
build-tools 36.0.0, NDK 27.1.12297006 and CMake 3.31.6 (`sdkmanager "cmake;3.31.6"`).
On Windows, React Native's native build has object paths longer than 260 characters.
Long paths must be enabled (`LongPathsEnabled=1`), and only the ninja that ships with
CMake 3.31 or later handles them. The script selects that CMake for you.

```powershell
node scripts/build-android.mjs                 # arm64-v8a + x86_64
node scripts/build-android.mjs --abi x86_64    # emulator only
```

It compiles the shared packages, runs `expo prebuild` if `apps/mobile/android` is missing,
then builds the release APK into `release/`, where `package-release` hashes it. Gradle signs with the debug keystore from Expo's template; set `CHB_KEYSTORE` and the script
re-signs the APK with your own release key (free; `apksigner` from the SDK build-tools):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\make-signing-key.ps1   # once: <dir>\chernobyl-release.jks + .pass (random, never printed)
$env:CHB_KEYSTORE = 'G:\Secrets\Android\chernobyl-release.jks'
node scripts/build-android.mjs                                        # or: --sign-only <apk>
```

Back up the `.jks` and `.pass`: updates must be signed with the same key, and a phone with the
app installed refuses an APK signed with a different one (uninstall and re-pair to switch keys).
It is not a Play Store identity (Play needs a developer account).

To test on an emulator, `scripts/device/validate.mjs` runs the phone checklist against the
APK and a real companion. It pairs, connects, restarts things, revokes the device and saves
evidence. The emulator reaches the PC's loopback as `10.0.2.2`.

### Android 4.4 tablets (KitKat client)

The main app needs Android 7.0. For an Android 4.4 tablet there is a separate native client,
`android-kitkat/` (ADR-019): same pairing, same E2E encryption, about 300 KB, no Google Play
services needed.

Build and sign it (JDK 17 + Android SDK; uses the cached Gradle 9.4.1 / AGP 9.2.1; runs the unit
tests first):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File android-kitkat\build-release.ps1
# -> release\chernobyl-kitkat-0.6.0.apk, signed v1 + v2 with CHB_KEYSTORE (default G:\Secrets\Android\chernobyl-release.jks)
```

Install on the tablet:

1. Settings → Security → turn on **Unknown sources**.
2. Copy the APK over USB and open it in a file manager, or `adb install release\chernobyl-kitkat-0.6.0.apk`.
3. Open **CHERNOBYL**. It starts on **Pair**.

Pair:

1. On the PC, with the companion running, create an offer for an address the tablet can reach:
   `chernobyl-companion --pair --endpoint ws://<pc-lan-ip>:8787` (a LAN bind needs `--token`), or
   your tunnel's `wss://…ngrok-free.app` URL. Offers expire after 5 minutes and work once.
2. Paste the `payload: {...}` line into the first field (or tap **Scan QR** and point the camera at
   the terminal QR), type the access token, tap **Pair and connect**.
3. The rail shows **Online** and Home fills in. "Keys stored in" on the Pair screen says whether the
   Android Keystore protects the stored key (the normal case) or only app-private storage.

Good to know on a real 4.4 tablet:

- `wss://` works: the app turns on TLS 1.2 itself and carries the Let's Encrypt (ISRG) roots that
  Android 4.4 lacks, so ngrok URLs validate. A certificate error in "Status" means some other CA.
- A foreground notification keeps the connection while the app is in the background. When the
  screen is off, KitKat may sleep the CPU and Wi-Fi; alerts then arrive when it wakes. Tick
  **Keep the connection awake** in **Settings** for instant alerts (costs battery). Settings also
  turns approval / session-finished alerts on or off and lists the approval audit history.
- The tablet has the main app's session tools: model, permission mode, context, rename and End
  chips, "/" commands, camera photos, the MCP sheet, PC sessions (Live on PC, fork), git pull and,
  when the PC turned it on (`"terminal": {"enabled": true}`), the Terminal tab under Files.
- "Refused: unauthorized" = wrong or missing token: type the right one and leave the payload field
  empty to keep the pairing. "Refused: unknown device" / "offer expired" = make a new offer.
  "device revoked" = pair again.
- Removing or changing the lock screen can wipe KitKat's keystore; the app then asks to pair again.

## Publish checksums (maintainer)

```powershell
node scripts/package-release.mjs
```

This hashes the release binary (and any `release/*.apk`) and
writes `release/SHA256SUMS.txt` in the standard `<hex>  <path>` format. It also
prints an explicit note that these are **unsigned** binaries — checksums prove
integrity, not authorship.

## Verify a download (operator)

Before running a downloaded binary, re-hash it and compare against the published
sum:

```powershell
node scripts/package-release.mjs --verify          # cross-platform
# or, in Git Bash:
sha256sum -c release/SHA256SUMS.txt
```

`--verify` re-hashes every artifact listed in `SHA256SUMS.txt` and exits non-zero
on any mismatch or missing file. Do this **before** you run an unsigned binary.

## Run

```powershell
.\chernobyl-companion.exe                 # loopback ws://127.0.0.1:8787 (+ diag 9487)
.\chernobyl-companion.exe --token <t>     # require a token (or set HOST_TOKEN)
.\chernobyl-companion.exe --pair          # print a single-use pairing QR
.\chernobyl-companion.exe --tui           # boot + terminal UI: sessions & approvals
                                          # (j/k move, a approve, x reject, r refresh,
                                          #  ? help, q quit) — loopback operator console
.\chernobyl-companion.exe --background    # windowless (used by autostart)
```

The default `companion.json` (in `%APPDATA%\CHERNOBYL`, or `CHERNOBYL_HOME`) enables a demo `mock` adapter whose hosts, agents, sessions and approvals the app marks **Simulated**; set `"enabled": false` on that adapter entry to boot without any demo data.

Start-on-login (user-level, no elevation):

```powershell
.\chernobyl-companion.exe --install-autostart    # HKCU Run key, launches --background
.\chernobyl-companion.exe --uninstall-autostart  # idempotent removal
```

### Windows setup from a terminal (`scripts/setup-windows.ps1`)

From a checkout with a release build, one script installs the exe, writes `companion.json`
(Claude Code on, your folders allow-listed, LAN bind), creates the access token, adds the
firewall rule (elevated prompt), registers start-on-login and prints the pairing QR:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1 -Workspaces 'G:\Projects\app'
```

| Flag | Effect |
|---|---|
| `-Workspaces 'C:\path\a','C:\path\b'` | required: the folders the agents may work in (allow-listed; each must exist). Claude Code is always set up for them |
| `-Port <n>` | companion port, default `8787` |
| `-Exe <path>` | release exe to install, default `services\companion-rs\target\release\chernobyl-companion.exe` |
| `-TunnelUrl wss://host` | second endpoint for away from home (a tunnel you run yourself); turns on `requireE2e` and checks that the tunnel reaches the companion |
| `-NgrokDomain <name>.ngrok-free.dev` | runs `ngrok http <port> --url <domain>` hidden, now and at every login, and sets `-TunnelUrl` to `wss://<domain>`; run `ngrok config add-authtoken` once yourself |
| `-Ngrok <path>` | where `ngrok.exe` is, default `C:\ngrok\ngrok.exe` (used with `-NgrokDomain`) |
| `-PhoneApprovals` | installs the PermissionRequest hook in `%USERPROFILE%\.claude\settings.json` (same as `--install-hooks`), so Claude Code sessions in a terminal or VS Code also ask the phone; the PC still asks after 120 s. Undo with `--uninstall-hooks` |
| `-Codex` | adds `{"id":"codex-1","type":"codex","enabled":true,"workspaces":[…]}` for the same folders; no `binary`: the companion finds `codex.exe` at every start (see Codex below) |
| `-OpenCode [-OpenCodeUrl http://127.0.0.1:4096]` | adds `{"id":"opencode-1","type":"opencode","endpoint":…,"basicAuthEnv":"OPENCODE_SERVER_PASSWORD"}` (attach-only) |
| `-StartOpenCode` | also runs `opencode serve --port <port> --hostname 127.0.0.1` hidden in the first workspace folder, now and at login (HKCU Run `CHERNOBYL OpenCode`); implies `-OpenCode`, loopback URLs only |
| `-EnableTerminal` | writes `"terminal": {"enabled": true}`: the paired phone can run shell commands in the workspaces **without approval prompts** (ADR-020). Off otherwise |
| `-Antigravity` | adds `{"id":"agy-1","type":"antigravity",…}` for the same folders (`agy acp`, ADR-022). Install agy and sign in first (run `agy` once); a warning is shown if agy is not found |
| `-AntigravityModel <id>` | implies `-Antigravity`; the model new agy sessions start on, such as `gemini-3.8-flash-low` (`agy models` lists them) |
| `-KeepAwake` | keeps the PC from sleeping on its idle timer while the companion runs, so the phone can always reach it. The screen still turns off, no power setting is changed, and the lid and the Sleep button still work. Uses more power on battery |
| `-ConfigOnly` | writes `companion.json` (and the launchers) and stops: no install, token, firewall, autostart or process changes |
| `-NoAutostart` | does not register start-on-login (the HKCU Run entries for the companion, ngrok and OpenCode) |

**If something crashes.** The companion and ngrok run under small hidden launchers
(`companion.vbs`, `ngrok-tunnel.vbs` next to the exe) that start them again after 10 seconds. To
stop them for good, end the two `wscript.exe` processes first, then `chernobyl-companion.exe` and
`ngrok.exe`.

**OpenCode password.** No password is ever written to `companion.json`. If you start `opencode
serve` with `OPENCODE_SERVER_PASSWORD`, set it as a *user* environment variable (System
Properties > Environment Variables, or `[Environment]::SetEnvironmentVariable('OPENCODE_SERVER_PASSWORD', '<pw>', 'User')`
in a PowerShell you then close), plus `OPENCODE_SERVER_USERNAME` if it is not `opencode`. Open
a new PowerShell before running setup: the companion and the OpenCode launcher both read it at
start, from `basicAuthEnv`. Unset means no auth (the server's loopback default).

**OpenCode runs from a terminal.** To see a terminal task live on the phone, run it through the
server the companion watches: `opencode run --attach http://127.0.0.1:4096 "..."` (the same URL
as `-OpenCodeUrl`; add `--dir <folder>` to pick the project, `-p` or `OPENCODE_SERVER_PASSWORD`
when the server has a password). A plain `opencode run "..."` starts its own private server on the
same data folder: its session shows up on the phone only at the companion's next probe (within
15 s), with its history, and is not streamed while it runs. The OpenCode TUI attached to the
server (`opencode attach http://127.0.0.1:4096`) streams the same way.

**Codex.** Install the Codex desktop app (or the CLI) and sign in there once (`codex login status`
should say "Logged in"); the companion never reads or copies the credentials. It finds `codex.exe`
on `PATH`, else the newest `%LOCALAPPDATA%\OpenAI\Codex\bin\<version>\codex.exe` the app
installed, at every start, so app updates need no config change (`"binary"` in the codex entry
overrides it). Verified with codex-cli 0.167.0-alpha.4.1. The companion starts one `codex
app-server` at boot to list your Codex threads in the workspaces; Codex asks the phone before every
file change and every command it does not know as read-only, runs without its sandbox, and marks
each workspace trusted in `%USERPROFILE%\.codex\config.toml`. Turns use your ChatGPT plan's limits.

**Antigravity.** Install Google Antigravity's `agy` CLI and sign in once (run `agy` in a terminal); `setup-windows.ps1 -Antigravity` (or `-AntigravityModel`) adds the runtime for the same folders. The companion runs `agy acp` (ADR-022) and uses `agy.exe` from `%LOCALAPPDATA%\agy\bin`, else from PATH, unless `binary` says otherwise. The phone answers agy's own permission prompts once at a time (allow or deny); the companion never writes agy's settings, so agy's own allow-rules still apply.

To use more than one account, open **Settings** in the CHERNOBYL app on your computer, or in a terminal:
`--sign-in save <name>` keeps the present account, `add <name>` signs in with another one, `use <name>`
changes to it, `list` shows them, and `remove <name>` or `clear` forgets them (ADR-034). The phone changes
between them under **Accounts and limits**.

**Hermes, Goose, GitHub Copilot CLI and Crush.** Install the agent and set it up in a terminal, then tick it in the CHERNOBYL app on your computer, which lists the ones it finds. Hermes runs most commands without asking anyone. To be asked on your phone about every command, run `hermes config set approvals.tools.terminal ask` once.

`scripts\test-setup-windows.ps1` checks the script without touching your real config, Run key
or variables (AST parse, then `-ConfigOnly` runs in a temp `APPDATA`, each file loaded by a debug
build of the companion).

## Backup / restore (same machine)

```powershell
.\chernobyl-companion.exe --backup  C:\backup\companion.journal
.\chernobyl-companion.exe --restore C:\backup\companion.journal
```

Restore refuses a checksum mismatch. PSKs inside the journal are **DPAPI-bound to
this machine + user**, so a restore onto a different machine requires re-pairing
the phone.

## Troubleshooting

### Windows SmartScreen ("Windows protected your PC")

Expected on first run — the binary is unsigned (ADR-007). To run it:

1. Click **More info**.
2. Click **Run anyway**.

Or unblock the file first (right-click → Properties → Unblock → Apply), or run it
from a terminal. This warning is a disclosed release limitation, not a bug.

### "connection refused" from the phone

- The companion binds loopback by default. For a phone on the same network, bind a
  LAN address and advertise it: `--bind 0.0.0.0 --endpoint ws://<lan-ip>:8787`
  (repeat `--endpoint` for LAN + tailnet + tunnel in one QR).
- A non-loopback bind **requires** `--token`; the companion refuses to start
  otherwise.
- For complete transport setup guides (LAN, Tailscale, tunnels), failover, and
  hardening, see [`REMOTE-ACCESS.md`](REMOTE-ACCESS.md).

### The phone connects but commands are refused

Beyond loopback a token alone is not enough (decision D2): the E2E session
handshake must complete first. Scan the pairing QR (`--pair`) so the phone holds a
per-device PSK, then the `hs_*` handshake seals every frame.

### "unauthorized" / socket closed 4001

Wrong or missing token. Set the same token on the companion (`--token` / `HOST_TOKEN`)
and in the app: **Connect your computer** > **No camera? Paste the code** > **Access key**.

### Console window flashes at login

Fixed: `--install-autostart` now writes `--background`, which detaches the console
after boot. Diagnostics remain on the loopback `/health` + `/metrics` routes.
