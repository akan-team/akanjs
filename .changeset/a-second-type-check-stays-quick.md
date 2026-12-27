---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

Type checks stay incremental on the next version of Bun. `bun check` of Bun 1.5.1 saves its state only when a flag asks for it, not when the tsconfig does, so every `akan verify` and `akan typecheck` there would have checked the whole project from the start.
