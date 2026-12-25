---
"@akanjs/devkit": patch
"akanjs": patch
---

A built app keeps the commands of `main.js ops` in `ops.bundle.js`, which loads when one is run. The gateway, which
stays in memory for as long as the app runs, no longer carries them. Whoever copies single files out of
`dist/apps/<app>` needs this one as well: without it an `ops` command says so and ends with 1.
