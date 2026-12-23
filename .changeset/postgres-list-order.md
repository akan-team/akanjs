---
"akanjs": patch
---

On Postgres, a list's page is read through the index of its sort, which every model has, where each page read and sorted
every live row. Over 100,000 rows the first 20 cost 0.2 ms instead of 9.5, and 20 from the 10,000th 1.5 ms instead of
49. It holds for a filter whose every field is in one index with `removedAt` and the sort; any other is read as before.
The rows and their order are the same, and no index is added or rebuilt.

A list's count and insight are read again only after something was committed, as on SQLite: while nothing is, a count
over those rows costs 0.2 ms instead of 4, or 24 with a condition no index serves. A write by any client of the same
Postgres server counts as one.

API-compatible: `CompiledQuery.raws` is added to what the query compiler returns, and nothing an app writes builds one.
