---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan start`, `build`, `test`, `verify` and the other commands that run or check an app stop at once in a workspace whose `akanjs` is not installed, and say to run `bun install`. In a fresh clone `akan start` said it was ready and served no page. `akan sync` and the commands that create files go on working there.
