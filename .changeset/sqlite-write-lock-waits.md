---
"akanjs": patch
"@akanjs/devkit": patch
---

A server keeps answering while another process holds the write lock of its SQLite file.

- A write that found the file locked by another replica, a migration or an ops command used to stop the whole process
  until the lock was free. It now waits in line while every other request is served, in the order the writes were asked.
- A wait longer than `database.sqlite.busyTimeoutMs` (still 5 seconds) answers 503 with the code `databaseLocked` and a
  `Retry-After`, where it answered 500. Nothing of that statement or transaction was written, so it can be sent again.
- Replicas that start together on an empty or changed file no longer fail with "database is locked": one prepares the
  tables and the others wait for it, up to five minutes.
- A process that writes without a pause leaves the others a gap, so their writes are no longer starved.
- `Retry-After` is sent for any 503 whose error names `data.seconds`, as it was for a 429. `fetch` reads such an answer
  as `base.error.serverUnavailable`, so a person sees that sentence in their language and a `retry` policy waits that long.

If you matched `SQLITE_BUSY` on an error, match `DatabaseUnavailableError.is(error, "databaseLocked")` from
`akanjs/service` instead; the SQLite error is its `cause`.
`SqliteDatabase.vacuum()` now returns a promise, because it waits for the lock too.

API-compatible: `DatabaseUnavailableError` is new and `DocumentDatabaseOwner` gains an optional member.
