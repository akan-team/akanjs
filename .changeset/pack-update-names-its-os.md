---
"@akanjs/cli": patch
---

`akan pack-update --platform` also takes `macos`, `windows` and `linux`, and fails on a computer of another OS before
anything builds. A release host that runs a pipeline's `desktop-ota` step names each entry's OS this way, so a step sent
to the wrong host no longer packs that host's own app. `--platform desktop` still packs for the computer it runs on.
