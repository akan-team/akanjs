---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

- `akan publish-update --republish` rolls back the channel of any desktop OS from any computer that holds the key: name it with `--platform macos|windows|linux` and `--arch`.
- `--republish` reads the channel's live release from `updates.url`: the new release goes past its sequence, keeps revoking what it revokes, and is refused when it differs in carrying a server. A live release that cannot be read is a warning, or a refusal when the release to sign again came from the feed too.
- A desktop app on the build a channel went back to drops a withdrawn release it had downloaded, instead of installing it as it quits.
