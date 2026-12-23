---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan test` takes along what a killed run left in the temp folder at its next start, where it waited a day. The test rule
no longer offers `bun test --isolate` run by hand, which leaves its tests' temp folders behind.
