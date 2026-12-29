---
"akanjs": patch
---

An update of the newest match (`updateOne`) finds the row by its id alone on SQLite. It also read every row that an index
gave for the filter: with `schema.index({ removedAt: 1, room: 1, createdAt: -1 })`, one update in a room of 100,000 rows
took 50 ms and takes 0.14 ms.

In a field of any kind (`Any`), a filter for an object is no longer answered by an index whose condition names the text
that spells that object. The rows that hold the object were missing from the answer.
