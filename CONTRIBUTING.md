# Contributing to CHERNOBYL

Thanks for looking. You can help without writing code: test on your phone, fix a sentence in the guide, report what confused you.

## Find something to do

- [Good first issues](https://github.com/NDcompany/Chernobyl/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22): small, with the files to start in and how to test them.
- [Help wanted](https://github.com/NDcompany/Chernobyl/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22): bigger, or needs hardware we don't have.
- Found a bug or have an idea? [Open an issue](https://github.com/NDcompany/Chernobyl/issues/new/choose) before you write a lot of code, so nobody builds something that can't be merged.

To take an issue, write "I'll take this" in it. It is yours for 14 days. After that somebody else may ask for it. If you get stuck, say so in the issue. That is fine, and it helps the next person.

## Set up

You need Node 20 or later. For the companion you also need Windows and stable Rust. You don't need a paid AI account: the app has a demo mode and the tests use made-up agents.

```powershell
git clone https://github.com/<you>/Chernobyl
cd Chernobyl
npm install
```

| You are changing | Folder | Run before you open a pull request |
| --- | --- | --- |
| Phone app | `apps/mobile` | `npm run dev:mobile` to see it, then `npm run verify` |
| Messages between phone and PC | `packages/protocol` | `npm run verify` and `npm run verify:e2e` |
| Companion (Rust) | `services/companion-rs` | `npm run verify:rust` (Windows) |
| Windows app (C#) | `apps/windows` | build the companion and `link-rs` in release mode, then `powershell -File apps/windows/build.ps1` |
| Tor and direct line (Rust) | `services/link-rs` | `cargo test --locked --manifest-path services/link-rs/Cargo.toml` |
| Android 4.4 app (Java) | `android-kitkat` | `./gradlew testDebugUnitTest` in that folder |
| Guide | the [wiki](https://github.com/NDcompany/Chernobyl/wiki) | send the new text in an issue; the wiki takes no pull requests |

Read [`apps/mobile/DESIGN.md`](apps/mobile/DESIGN.md) before you change a screen. Decisions and their reasons are in [`docs/decisions`](docs/decisions).

## Open a pull request

1. Fork the repository and make a branch in your fork.
2. Change one thing per pull request. Small ones get reviewed first.
3. Add or change a test when you change behaviour.
4. For anything visible, add a screenshot from before and after. Use demo mode: never show a pairing code, a token, a real path or an email address.
5. Fill in the short form that opens with the pull request.

A few rules keep the app safe:

- The companion has no third-party crates. Please keep it that way. A new package elsewhere needs a reason in the pull request.
- Changes to pairing, encryption or approvals need an issue first, and they take longer to review.
- A large or risky feature goes in switched off, behind a setting, until people have tried it.
- Nothing may send the user's data anywhere except between their own phone and their own PC.
- AI tools are fine. Say that you used one, read every line yourself and test it. We close pull requests that nobody has run.

## What happens next

1. The first time you contribute, a maintainer starts the automatic checks by hand.
2. We read the change and try it. For app changes we build it and use it on an emulator or a phone.
3. We answer within 7 days, with a yes, with questions, or with a no and the reason.
4. Every merged pull request becomes one commit on `main`, so a change that causes trouble can be taken out again without touching the others.
5. Your change ships in the next release, and the release notes name you.

## Credit

There is no money in this today. What you get is credit, for code and also for testing, design, translation and documentation: in the release notes, in the contributors list in the [README](README.md#contributors), and on the [ScriptXeno](https://scriptxeno.github.io) blog.

We only list people who say yes. Choose the name and link in the pull request form, and ask us at any time to change or remove them.

## Licence

CHERNOBYL is free under the [GPL-3.0](LICENSE). By contributing you agree that your work is published under the same licence. You keep the copyright, and there is no agreement to sign.

## Security problems

Please don't open a public issue. Follow [SECURITY.md](SECURITY.md).

## Behaviour

The [code of conduct](CODE_OF_CONDUCT.md) applies everywhere in this project.
