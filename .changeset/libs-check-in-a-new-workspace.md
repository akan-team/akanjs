---
"akanjs": patch
---

In a workspace that installed `libs/shared`, `akan typecheck shared` and `akan test shared` pass again. One test imported
the native core from a package that only the framework's own repository has.
