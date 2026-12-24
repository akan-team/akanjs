---
"akanjs": patch
---

A Postgres that answers but saves nothing, as when its disk hangs or its synchronous replica is gone, no longer takes the
whole server with it. Writes used to wait without end and held every connection, so reads stopped as well.

- After 15 seconds (`database.postgres.hangTimeoutMs`) the writes that wait answer 503 `databaseUnanswered`, as they may be
  stored, and later ones answer 503 `databaseUnwritable` at once. Reads go on.
- Writes go through again within a second or two of Postgres saving, without a restart. The log says when it began, what is
  wrong and when it was over, as it now does for a hang and for a lost connection.
- A large write that is only slow is left alone while Postgres's log moves on.
- A Postgres whose disk is full or that became a read-only replica answers `databaseUnwritable` instead of a 500.

API-compatible: `DatabaseUnavailableError` has the new code `databaseUnwritable`.
