---
"akanjs": patch
---

`updateOne(query, update, { upsert: true })` stores one row when several callers ask for the same missing row at once.
Each of them used to find nothing and insert, on Postgres and SQLite alike. The one that comes second now finds the first
one's row and updates it, so counters lose nothing. An upsert that inserts runs in a transaction of its own, or in the
one it was called in.

API-compatible: a `SqlDialect` may have `lockInTransaction`.
