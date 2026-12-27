---
"akanjs": patch
"@akanjs/native": patch
---

A large file shared to an installed web app is kept some seconds after it was sent. When something else was shared
meanwhile, the page was open already and never showed the file, only the next reload did. `useIncoming()` now lists it
as soon as it is kept, and what one window of the app finished leaves the lists of its other windows.

API-compatible: no name or type changes.
