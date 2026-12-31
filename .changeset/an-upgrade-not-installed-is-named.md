---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A command says so when `package.json` asks for another `akanjs` than the one installed, as after a `git pull` that brought an upgrade, and names `bun install`. `akan verify` answered `verify ok` on the old version, or told a person to rename files of `libs/shared` that the new version knows.
