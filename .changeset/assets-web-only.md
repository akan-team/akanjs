---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`assets.webOnly` in `akan.config.ts` keeps files of `public/` out of the phone and desktop apps, and so out of their
updates, while the web still serves them: `assets: { webOnly: ["downloads", "press/*.zip"] }`. A library names its own in
its own `akan.config.ts`. A native build warns of a name that matches nothing. Files no browser may fetch still belong
in `private/`.

API-compatible: `AkanAssetsConfig` and `LibAssetsConfig` gain `webOnly`, an empty list unless set.
