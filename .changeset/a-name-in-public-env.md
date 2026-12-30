---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

fix: `akan start` and `akan build` say when a name in `publicEnv` reaches no browser

A browser build carries the variables named `AKAN_PUBLIC_…` and no other, so another name listed in `publicEnv` of
`akan.config.ts` was read as `undefined` in the browser and nothing said why.
