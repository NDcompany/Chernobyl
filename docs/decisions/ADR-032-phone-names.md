# ADR-032: What a phone is called

**Status:** Accepted 2026-12-25 (owner's request)
**Relates to:** ADR-011 (E2E session), ADR-029 (name and picture), ADR-030 (several computers)

## Context

A person can have several phones and tablets on one computer. The Windows app listed them as "Phone
added 25 December, 19:20", because no phone said what it is.

## Decision

1. **`device_set { name }`**, advertised as `devices.v1`, sent after every connect and a second after a
   change. The name is what the person typed in Settings, or the maker and model Android reports
   ("Samsung SM-T531"). One field: the computer has no use for the model beside the name.
2. **Which phone it is comes from the encrypted session**, never from the message, so a phone can only
   name itself. Without a session it is refused.
3. **1 to 60 characters on one line**, no control characters, no double spaces and nothing that turns
   text around, checked on both sides: `--devices` prints the name in a line the Windows app reads.
4. It is stored in the device's own record, only when it changed.
5. **Phones are counted, not connections.** A phone that changed networks keeps its old connection for
   up to a minute, and the Windows app said "2 phones are connected".

## Consequences

- Two phones of the same model have the same name until the person changes one.
- The Android 4.4 app says its model until the person gives the tablet a name in Settings.
