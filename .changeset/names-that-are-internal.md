---
"akanjs": patch
"@akanjs/devkit": patch
---

Exports of `akanjs` that only the framework itself uses are marked `@internal`, and an editor shows the mark when you
point at one. No name is gone and no type has changed. From here on a patch may change such a name and a major may drop
it, so an app that imports one should say so in an issue.
