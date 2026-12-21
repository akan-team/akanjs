---
"akanjs": minor
"@akanjs/cli": minor
"@akanjs/devkit": minor
---

`akan publish-update <app> --pack <dir>` signs a desktop pack that `akan pack-update --platform desktop` wrote on another computer, using the update key of the computer that runs it. Each OS's app can then be built (and code-signed or notarized) on its own machine while the update key stays on one. The command checks the pack's archive and delta against its manifest, refuses a pack of another app id or `updates.target`, and writes the release as `publish-update` does, so `--upload` and `akan push-update --platform <os> --arch <cpu>` take it from there. The pack sets the OS, CPU, target and env; given flags must match it. The native build API gains `signAppUpdate` and moves to 0.17.0, so install matching versions of akanjs and @akanjs/cli. No upgrade step is needed.
