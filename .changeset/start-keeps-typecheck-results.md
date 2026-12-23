---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan start` no longer throws away what the last typecheck found out, so the `akan verify`, `akan typecheck` or `akan build` after it checks only what changed. In a large app that check took 103 s after every start and takes 21 s now (15 s and 5 s with `bun check`).

A dev server started while `akan build` or `akan verify` runs on the same app no longer makes that build fail with "ENOENT … .akan/generated": it leaves the files the build is reading.
