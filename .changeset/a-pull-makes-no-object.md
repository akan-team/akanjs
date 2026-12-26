---
"akanjs": patch
---

`u.pull()` below an optional object leaves a document without that object as it is: `updateMany({}, { "stat.tags":
u.pull("old") })` gave each of them `stat: { tags: [] }`, so `doc.stat` was no longer empty and its other fields read as
`""`, `0` or a date of 1969. An object stored as `null` was left alone already.

API-compatible: no declaration changes.
