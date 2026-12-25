# ADR-034: Several Antigravity accounts on one computer

**Status:** Accepted 2026-12-26 (owner's request)
**Relates to:** ADR-011 (E2E session), ADR-022 (Antigravity), ADR-027 (accounts and limits), ADR-023 (Windows app), PRIVACY.md

## Context

`agy` holds one sign-in at a time. A person with two Google accounts has to sign out and in again to
change, which only works at the computer. The owner uses agy-cli-manager by zcop (MIT) for this and
wants the change on the phone.

On Windows `agy` keeps the sign-in in the Credential Manager, as the generic credential
`gemini:antigravity`, and the same bytes in `~/.gemini/antigravity-cli/antigravity-oauth-token`.

## Decision

1. **The saved sign-ins are credentials of our own beside `agy`'s**, `CHERNOBYL:antigravity:<id>`, with
   the name the person gave as the user name. Windows encrypts them for this Windows account and lists
   them in its own Credential Manager. We keep no file and no index. This changes ADR-027 point 1 for
   Antigravity: its sign-in is read and written, on the computer only.
2. **A phone sees names, never a token.** An `accounts_result` entry gets `signIns: [{ id, name, active }]`
   where the program can be switched. That is also how a phone knows it can be, so there is no new feature
   name. `sign_in_switch { agentId, signInId }` makes one the account in use. Its ack says it was taken, and
   an `accounts_result` with the same `commandId` brings the accounts as they are then, or `error` with the
   reason. Both only inside the encrypted session of a paired phone, never journaled or logged.
3. **A sign-in is changed only while no `agy` runs**, because a running one writes its own back when it
   renews it. The companion closes its own `agy acp` when that has nothing to do, as after an idle time.
   When it works, or when a terminal has `agy` open, the change is refused in words a person can act on.
4. **Nothing is lost on the way.** The sign-in in use is saved first, with its newest token and also when
   nobody saved it before. The new one is read back after writing, and the earlier one restored on a fault.
   Where `agy`'s file exists it is changed along with the credential; it is never made.
5. **Accounts are added on the computer only**, with `agy login` in a window of its own (Windows app, or
   `--sign-in add <name>`). `agy logout` is never called, because it may end the sign-in at Google.
6. **The person chooses.** CHERNOBYL never changes accounts by itself, also not when a limit is reached.

## Consequences

- The change is for the whole computer: terminals and other programs that use `agy` get the account too.
- Windows can lose a change to a credential when several programs change theirs at the same instant (seen in
  tests from three processes at once, never with one). Every write and removal is read back and repeated, and
  the companion makes one change at a time. In the worst case a saved account has to be signed in to again.
- Any program that runs as the same Windows user can read these credentials, as it can `agy`'s own.
- Conversations stay on the computer. Whether `agy` continues one under another account is up to `agy`.
- Windows only. Elsewhere `signIns` is absent and nothing changes.
- When `agy` changes how it keeps its sign-in, it is refused as "another form" and left untouched.

The way of switching (keep, write, read back, restore) follows agy-cli-manager. No code was taken from it.

**Tested** with credentials made for the tests. A change between two real accounts still needs a person at
the computer who can sign in to both.
