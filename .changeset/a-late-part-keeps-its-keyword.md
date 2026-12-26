---
"@akanjs/devkit": patch
---

A part or a file loaded late by `await import()`, `return import()` or `void import()` loads in a built app. The build could
write the keyword and its own loader into one name, and the page then failed where it reached that line.

API-compatible: no declaration changed.
