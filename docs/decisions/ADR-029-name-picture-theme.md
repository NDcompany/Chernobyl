# ADR-029: The name, picture and theme on both sides

**Status:** Accepted 2026-12-25 (owner's request)
**Relates to:** ADR-011 (E2E session), ADR-023 (Windows app), PRIVACY.md

## Context

The phone asks what to call the person and takes a picture and a theme. The Windows app knew none of
it: always white, with no name.

## Decision

1. **The phone is where they are chosen.** The Windows app shows them: "Hello, <name>", the picture
   and the same theme. "System" on the phone means each device follows its own setting.
2. **`profile_set { name, theme, picture? }`**, advertised as `profile.v1`, sent after every connect
   and a second after a change. It always holds all of it, so a removed picture goes away on the
   computer too, and nothing has to be merged. With two phones, the last one to say wins.
3. **A small copy of the picture:** a 192 px JPEG, about 15 KB. The companion takes only a JPEG and at
   most 60,000 base64 characters. `expo-image-manipulator` (Expo's own) makes it, because the picker
   cannot resize.
4. **Only inside the encrypted session, never journaled.** The companion writes `profile.json` in its
   own folder; the Windows app reads it. It goes nowhere else.

## Consequences

- A new package in the phone app (ADR-004: needed, nothing installed could do it).
- The name cannot be changed in the Windows app. Add that when somebody asks for it.
