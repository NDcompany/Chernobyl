# ADR-024: Reaching the PC from other networks over Tor

**Status:** Accepted 2026-12-24 by the owner ("1 yes"), off by default
**Relates to:** ADR-007, ADR-011 (transport), ADR-012 (phone crypto), ADR-023 (Windows app), `docs/PRIVACY.md`, `docs/REMOTE-ACCESS.md`

## Context

A phone on mobile data cannot open a connection to a home PC. Every fix so far (ngrok, a VPN, an
open port) needs an account or router work. The owner asked for something that is free for good,
needs nothing set up, and never passes through a server of ours.

## Decision

- `services/link-rs` is one small Rust crate on `arti-client` (the Tor Project's own Rust client).
  On the PC it hosts a private onion address that leads to the companion's port. On the phone it
  opens that address and gives the app a local port. The companion and the app's WebSocket code
  stay as they are.
- It is a program and a library of its own. The companion stays std-only (ADR-010): the Windows
  app starts `chernobyl-link.exe` next to it, and the phone loads `libchblink.so`.
- Off by default. The Windows app has a switch. When it is on, the pairing code carries the onion
  address as its last endpoint, so the phone tries the home network and ngrok first.
- The phone starts Tor only when 700 ms of trying the other addresses brought nothing.
- Nothing about Tor is trusted. `requireE2e` is always on, and the pairing key encrypts every
  message between app and companion before Tor sees it. The onion address is not a secret that
  protects anything: without the pairing key a visitor gets a refused handshake.

## Consequences

- Measured on 2026-12-24 (emulator, home address blocked): first connection 17 to 32 s, reopening
  the app 12 to 18 s. Good enough to be reachable, not for speed. A direct line is planned.
- Tor relays see that a phone and a PC use Tor, not what for or with whom. Some networks block Tor.
- The app grows by about 9 MB per processor type, the Windows app by about 10 MB.
- `link-rs` has crates.io dependencies, unlike the companion. CI builds it with `--locked`.
