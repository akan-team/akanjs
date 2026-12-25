---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

The test rule no longer offers `bun test --isolate` run by hand, which leaves its tests' temp folders behind: `akan test`
removes them, those of a killed run at its next start.
