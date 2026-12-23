# ADR-023: A Windows app installs and runs the companion

**Status:** Accepted
**Date:** 2026-12-23
**Relates to:** ADR-007 (unsigned installers), ADR-010 (std-only companion), ADR-011 (transport)

## Context

Setting up the companion needed PowerShell, folder paths typed by hand and a QR code drawn in a
terminal. The owner asked for an app anyone can use, with no commands to see.

## Decision

- `apps/windows` is one small program, `CHERNOBYL-Setup.exe`. It copies itself to
  `%LOCALAPPDATA%\Programs\CHERNOBYL`, holds the companion inside it, writes `companion.json`, keeps
  the companion (and an optional ngrok) running, and shows the pairing code, the paired phones and
  the state in a window and an icon next to the clock.
- It is C# on the .NET Framework that ships with Windows, built with the compiler that ships with
  Windows. No package is added, and the companion stays std-only Rust.
- The companion stays a separate process. The app asks it through its own command line
  (`--pair --json`, `--agents`, `--devices`, `--revoke`) and the loopback `/health`.
- `app.json` holds what the person chose. `companion.json` is written from it at every start;
  settings the app does not own (ports, an OpenCode server, a model) are kept.
- `requireE2e` is always on. The access token stays in the user variable `HOST_TOKEN`, never in a
  file, a log or a command line.
- It takes over from `scripts/setup-windows.ps1`: same folder, same token, so paired phones stay
  paired. The script stays for people who prefer it.

## Consequences

- The app is unsigned, so Windows SmartScreen warns on the first start (ADR-007).
- The firewall rule covers Private networks only. The app says so and offers to add it.
- The app does not look for updates: that would contact a server, which docs/PRIVACY.md rules out today.
