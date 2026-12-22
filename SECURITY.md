# Security

Please report security problems privately, not in a public issue: write to contact@ndcompany.in with "CHERNOBYL security" in the subject. Say which version and system you use, what happens, and how to reproduce it.

Examples: reaching a paired computer without pairing, reading messages between the phone and the computer, or approving an action the owner did not approve.

Fixes go into the next release, so please check that the problem is still there in the [latest version](https://github.com/NDcompany/Chernobyl/releases/latest) first.

From the release after 0.1.2, every app file is built and attested by GitHub Actions from the tagged source. To check that a file you downloaded came from there:

```shell
gh attestation verify <file> --repo NDcompany/Chernobyl
```
