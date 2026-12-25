---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/code": patch
"@akanjs/devkit": patch
---

Methods, re-exports and helpers that nothing called are gone from the packages, and five copies of a helper `akanjs`
already had now use it. Nothing that an app can import has changed.
