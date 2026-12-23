---
"akanjs": patch
---

On SQLite, a list's count and insight are read again only after something was written. While nothing is written, a count
over 100,000 rows costs about 10 µs instead of 2 ms, and one with a condition no index serves 9 µs instead of 22 ms. A
write from this process or any other, a rollback and an open transaction are all seen, so the numbers are never late. A
condition written with `q.raw()` is counted every time, since it may read the clock.

API-compatible: `DocumentDatabaseOwner.readSteady` is optional, so an owner written before it still satisfies the type.
