---
"akanjs": patch
---

A list over a large table that also holds removed rows reads the index that fits it, on SQLite and Postgres. The database's
own statistics cannot describe `removedAt`, where every live row shares one empty value, so it picked the wrong index or
sorted the whole table for one page. Among 100,000 rows with a fifth removed, on SQLite:

- a project's tasks by score take 2.4 ms instead of 50 ms,
- a loader reading 100 rows by a field takes 1.6 ms instead of 106 ms,
- a count or an `updateMany` on a condition no index serves takes about half the time.

At a million rows the first takes 10 ms instead of 8.8 s, and the second 8 ms instead of 3.4 s.

On Postgres, a list whose sort has an index reads that index for its first page. It could sort every live row instead, four
seconds at a million rows, now 4 ms. A filter listing a single value (`q.oneOf([status])`) is served like the value alone.

An index a release adds to a table with rows in it is used well from the first request, where SQLite used to send every list
of that table through it until the next restart.

On the first boot, each Postgres table is told once how to count `removedAt`: a setting on the column and an `ANALYZE` of
it, which block neither reads nor writes.

API-compatible: `DocumentDatabaseOwner.indexesBuilt` and `liveShareOf` are optional, so an owner written before them still
satisfies the type.
