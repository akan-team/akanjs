---
"akanjs": patch
---

On Postgres, two writes that wait for each other's rows no longer end in a 500 for one of them. Postgres undoes one of
the two whole (`40P01`, a deadlock), and that one is now sent again, up to four times with a short random wait: a single
write such as `updateMany`, a `create<Model>Many`, and a `bulkWrite` without `upsert`. The log names the write that was
sent again. The same goes for `40001`, which a stricter isolation level answers when a row changed meanwhile.

Inside `this.transaction()` nothing is sent again, because its function may have done more than ask the database. It
fails with a `DatabaseUnavailableError` of the new code `databaseConflict`, a 503 with `Retry-After`: nothing of the
transaction is stored, and its function can be run again if it did nothing else.

API-breaking: a `catch` that looks for `code === "40P01"` or `"40001"` takes
`DatabaseUnavailableError.is(error, "databaseConflict")`, whose `cause` is the error of the driver, and a `switch` over
every `DatabaseUnavailableErrorCode` gains the case.
