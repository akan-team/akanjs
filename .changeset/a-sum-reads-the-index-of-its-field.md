---
"akanjs": patch
"@akanjs/devkit": patch
---

On SQLite, an insight with a sum reads an index that holds every field it names, and opens no document. With `schema.index({ removedAt: 1, status: 1, amount: 1 })`, the count, the open ones and the total of 900,000 rows take 128 ms in place of 1,231 ms, and those of one status 9 ms in place of 246 ms. Declare the index with the added field last; without it, everything reads as before. The numbers are the same: a stored value that is not a number still counts as nothing. In local development, a sum slower than `AKAN_LOG_SLOW_STATEMENT_MS` now has its index named in the `QueryPlan` warning.

API-compatible: `SqlDialect` and `StatementPlanner` have one more optional member each, `indexedSum` and `holdsFields`, and `SqliteDialect` has the first; a dialect without it reads as before.
