---
"akanjs": patch
---

**On Postgres, two `bulkWrite` calls that go through the same rows in another order wait for each other.** Each took its rows one after another, so when two buyers ordered the same two products, one listed first by the one and last by the other, each could hold a row the other waited for. Postgres then undid one after a second. Inside `this.transaction()`, where a stock is usually taken, that buyer got 503 `databaseConflict`.

`bulkWrite` now takes the rows its operations name by `id` before the first of them, in the order of their ids. The operations still run in the order given, with the same results. That costs one short statement, and a row it names is waited for even where the rest of its filter does not match. Operations given in the order of the ids need neither, and on SQLite nothing changes.

Operations that find their row by another field still lock in the order given: sort them the same way everywhere. A transaction that writes some of the same rows one by one goes through them in the order of their ids, or it can cross a `bulkWrite` even if both follow another order.

API-compatible: `SqlDialect` gains an optional member, `lockRows`; a dialect without it writes as before.
