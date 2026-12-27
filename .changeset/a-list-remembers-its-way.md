---
"akanjs": patch
---

A list that can be read along an index of its sort or through one of its filter no longer tries both each time. A server
remembers which was the shorter way for each list, and for lists that differ in their values alone, and reads the page
that way in one statement. It looks again where that page comes back short, where new statistics change what an index is
good for, and at every 32nd read. Of 20,000 rows on SQLite, the first page of a range many rows meet took 2 trial
reads and 142 µs and now takes 0.07 and 86; one of an owner 2 and 303 µs, now 0.07 and 156; and one whose matches lie far
down the sort 12 and 3.9 ms, now 0.34 and 1.4.

A test of an app that looks for `SCAN` in what `EXPLAIN QUERY PLAN` says of a list may meet `SCAN walk` and
`SCAN (subquery-1)`. Both read the few rows an index found, not the table.

API-compatible: `termsOf` of `QueryCompiler` in `akanjs/service` is new, and used by the framework alone.
