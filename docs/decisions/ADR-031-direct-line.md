# ADR-031: A direct line between phone and PC

**Status:** Accepted 2026-12-25 (the owner allowed STUN by mail on 2026-12-24, on the condition that the privacy page names it)
**Relates to:** ADR-024 (Tor), ADR-011 (E2E session), `docs/PRIVACY.md`, `services/link-rs`

## Context

Over Tor a message takes about half a second to get there and back, sometimes a full second. That is fine for
approvals and tiring for a chat. The owner wants the connection to work from anywhere, free for good,
and never through a server of ours, not even for introductions.

## Decision

1. **Every connection starts over Tor and moves to a direct line when there is one.** Tor makes the
   introduction, so no server of ours is needed. Neither the app nor the companion notices:
   everything happens in `services/link-rs` (`direct.rs`), on both ends.
2. **How they find each other.** Each side asks a public STUN server which address it has on the
   internet (Cloudflare; Google only when Cloudflare is silent). They exchange those addresses,
   their home network addresses, a certificate and a secret through Tor, and then speak QUIC.
3. **The PC knocks first.** Its first packets travel only six steps: enough to open its own routers, too
   few to reach the phone's. A router that sees a stranger's packet before its own side has sent one can
   refuse everything that follows. That was seen on the owner's line, behind three routers in a row.
4. **Moving loses nothing.** Tor carries frames; a last frame in each direction says that the rest
   comes over the direct line. If the direct line breaks, the connection ends and the app
   connects again over Tor, which stays open for that. A line that broke within two minutes is not
   tried again until the phone changes network.
5. **The PC tells its address only to a paired phone.** The onion address alone is not enough. The companion
   ends every connection without an E2E session after 20 s, so the link waits 45 s before it tells. The
   phone keeps the secret of its last direct line, which lets it skip that wait until the link restarts.
   For this the companion's limit now also covers a peer that starts a frame and stalls.
6. **Nothing about the direct line is trusted.** The E2E session of ADR-011 runs through it as it does through
   Tor. The certificate and the secret only keep strangers out.
7. **Old and new versions work together.** The new phone asks on onion port 81 and falls back to port 80.
   An old phone still reaches a new PC on port 80. Both stay on Tor.

## Consequences

- Measured on 2026-12-25 between the owner's home line and a server in another network: one round trip
  went from 370 to 750 ms (Tor) to about 42 ms, and 2 MB there and back from 8 s to 0.5 s. The first direct line
  starts after about 46 s, later ones about a second after connecting. Short pauses of 100 to 500 ms were seen on it.
- Some mobile networks give a phone a new outside address for every destination. Behind those the direct line
  may not open, and the connection stays on Tor as before. Not yet tested on a real mobile network.
- Cloudflare or Google sees the internet address of the PC and the phone and when they ask, nothing else.
  The phone's and the PC's internet providers can see that the two talk to each other.
- An unpaired phone that still holds a fresh secret can learn the PC's internet address until the link
  restarts. It cannot get in.
- `link-rs` gains `quinn`, `rcgen` and `socket2` (MIT or Apache-2.0).
