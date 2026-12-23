---
"@akanjs/devkit": patch
"@akanjs/language": patch
---

`akan sync-architecture` and the framework map read the framework's own source alone: a benchmark file's imports, or a
workspace a stopped test run left in a package's `local/` folder, no longer count as part of it.
