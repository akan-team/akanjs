---
"akanjs": patch
"@akanjs/native": patch
---

A large file shared to an installed web app, or opened with one, could be gone without a word. The browser writes a file
only some time after it takes it, and the app went on at once: a full disk, or an update of the app at that moment, lost
the file and the words beside it. The page now opens once the share is written, and a file there is no room for is
named in `skipped` with the reason `size`.

API-compatible: no name or type changes.
