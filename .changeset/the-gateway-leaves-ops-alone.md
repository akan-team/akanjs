---
"@akanjs/devkit": patch
---

A built app keeps the commands of `main.js ops` in `ops.bundle.js`, which loads when one is run. The gateway, which
stays in memory for as long as the app runs, no longer carries them. An image or a copy of the build needs that file as
well, as it needs every file of `dist/apps/<app>`.
