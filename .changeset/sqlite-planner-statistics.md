---
"akanjs": minor
---

On SQLite, a list or count filtered by a field with its own index reads through that index again. With no statistics
gathered, the planner took `removedAt IS NULL` for a selective condition, so wherever a model's sort index also covered
the whole order (a filter sort such as `{ createdAt: -1, id: -1 }`) it walked every live row in that order instead.
The adaptor now runs `PRAGMA optimize` at boot, before its read connection opens, and again with the daily search
optimization, after which the read connection reopens to load the new statistics; `SqliteDatabase.analyze()` runs the
same on demand. The first boot after upgrading reads each table once (about half a second for a million rows under
seven indexes); a later boot analyses a table again only once it has grown or shrunk about tenfold or gained an index.
No upgrade step is needed.
