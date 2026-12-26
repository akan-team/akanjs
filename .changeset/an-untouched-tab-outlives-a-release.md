---
"akanjs": patch
"@akanjs/devkit": patch
---

A tab that was opened and never touched asked for one small file at its first press. After a release the new servers no
longer had that file: the browser's console showed a 404, and an app that loads the page anew for a lost build file lost
that press. The file now comes while the page is idle after its load, so the first press asks for nothing.

API-compatible: no declaration changes.
