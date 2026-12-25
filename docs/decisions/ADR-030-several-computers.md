# ADR-030: Several computers, one on screen

**Status:** Accepted 2026-12-25 (owner's request: nobody may mix up computers or sessions)
**Relates to:** ADR-011 (E2E session), ADR-012 (pairing), ADR-026 (auto-approval), PRIVACY.md

## Context

The phone kept one pairing: scanning a second computer's code replaced the first. The owner works on
several computers and wants each kept apart, "so he does not mix up computers or devices". Agents and
hosts have the same ids on every computer (`claude-1`), so one merged list would need every id
rewritten in both directions, and one mistake there would send an answer to the wrong computer.

## Decision

1. **Every paired computer has its own connection, snapshot and features** (`src/data/links.ts`). All of
   them stay connected.
2. **One computer is on screen.** `useSnapshot`, `getTransport` and the store's connection fields hold that
   one's state, so every page, search, new task and answer belongs to it. Changing it closes the pages of the
   one before. No id is ever rewritten.
3. **The name is always in sight when there are several:** in the header of Home, Sessions, Agents and
   Approvals, where a tap lists the others, and under the title of New task and Accounts. With one
   computer nothing changes.
4. **The others still speak up.** Alerts come from all of them, name the computer and open on it
   (`data.computer`). A card on Home and Approvals says that another one waits; the Approvals badge
   counts those too. One ongoing notification names every computer.
5. **Secrets per computer:** `chernobyl_pairing.<id>` and `chernobyl_host_token.<id>` in the keystore. A
   token is sent only to the addresses of the code it came with. The list of ids and names is in the app's
   database: neither is a secret. The single pairing of 0.3.2 and before is moved at the first start; the
   old copy goes only once the new one reads back.
6. **The code carries the computer's name** (`"name"`, additive). Until now the first message on the phone
   showed the internal id. Older apps ignore the field; older computers do not send it.

## Consequences

- One connection per computer, so somewhat more battery with each of them.
- Adding or forgetting a computer reconnects all of them for a moment.
- The name, picture and theme (ADR-029) go to a computer when it comes on screen.
- Two computers with the same name look the same. Add own names for them when that happens to somebody.
- The KitKat app still keeps one computer.
