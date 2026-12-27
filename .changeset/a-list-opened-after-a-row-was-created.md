---
"akanjs": patch
---

A live list opened shortly after a row was created or moved shows that row as it is stored when two writes of it overlap.
The server judged what a list shows by the row before the first write it had heard of, so a list opened later could keep
the values of the older write, keep a row that had left it, or miss one that had come. It now goes by the rows written
since, and where those do not say what a list shows, that list is read again.

API-compatible: `LiveSyncHub` gains `openings` and `roomsWith`; nothing it had changes.
