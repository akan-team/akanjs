---
"akanjs": patch
---

A transaction that meets a full disk on SQLite is taken back whole. SQLite may undo everything the transaction wrote when
a statement in it finds the disk full; if the code caught that failure and went on, its next writes were stored on their
own. They are now refused, and so is the transaction.

A write that finds the disk full, failing or read-only answers 503 `databaseUnwritable` with `Retry-After` instead of a
500, in the app's database and in the cache and job queue of `single` mode. Writes go through again once there is room.
