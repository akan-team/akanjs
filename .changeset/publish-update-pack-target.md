---
"@akanjs/cli": patch
---

`akan publish-update <app> --pack <dir>` no longer asks for `--target`: the target, env and CPU come from the pack, as the help says. Without `--pack` and with several targets, `--target` is still asked for on a terminal. When nothing is uploaded, the closing line now says so before naming where the release goes.
