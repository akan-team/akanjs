---
"akanjs": patch
---

On SQLite, a filter that asks for a value and for a field that is empty, as `q.all({ room: id }, q.empty("parent"))`,
no longer reads every row without a `parent` to find the few of that room. SQLite keeps one average for all values of a
field and takes "is empty" for one of them, so it cannot tell that most rows are meant. The server now looks first how
many rows have the value. A count, a sum or a list of every match is read by the index of the value where they are 500
at most, a page that SQLite ends early where they are 200 at most. A page in order of `createdAt` or `updatedAt` is read
that way for a larger value too, where the index gives that order and the filter asks nothing else of that time.

Every other read goes out as in 4.0.3, among them a count of a larger value and a filter with `q.raw`. Where a look does
not help, it costs itself and at most those 500 or 200 rows more, and the same read goes without one for ten seconds.
There is nothing to declare. Postgres and a database held in memory read as before.

API-compatible: `SqliteDatabase` has one more method, `readPlans`, which `DocumentDatabaseOwner` names as optional.
