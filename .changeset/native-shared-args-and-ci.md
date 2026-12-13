---
"@akanjs/native": patch
---

The package no longer exports `@akanjs/native/core/protocol`, `@akanjs/native/core/kernel`, `@akanjs/native/core/contract`, `@akanjs/native/desktop/dispatcher` or `@akanjs/native/desktop/delta`; nothing imported them. Import from `@akanjs/native/core` and `@akanjs/native/desktop` instead.

The filesystem, file-picker, sqlite and http plugins, the toast, haptics, share and local-notifications argument checks, and the update kernel now share one argument and base64 module. Base64 follows one rule everywhere: the standard alphabet, padding optional, no whitespace (update envelopes and signing keys still also need whole, padded groups). The file picker's `saveFile` checked base64 data this way already, so no call accepts less than before.

iOS and macOS signing share one identity lookup, which now always runs `/usr/bin/security` (the iOS lookup used the first `security` on `PATH`). An identity named in `signing.identity` for a macOS build may now be given without its team suffix, as an iOS build already allowed, and a missing one lists the identities the keychain has.

`scripts/move-check.ts` is now `scripts/pre-release-check.ts`.
