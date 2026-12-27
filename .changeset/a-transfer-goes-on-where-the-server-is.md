---
"akanjs": patch
"@akanjs/native": patch
---

A transfer between a desktop app and the server it carries, cut short by a quit, goes on with that server at the next
start, whatever port it has by then.

API-compatible: `DesktopServerStatus` gains `startedAt`.
