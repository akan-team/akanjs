---
"@akanjs/native": patch
---

The `sqlite` plugin works on Android 10 to 14.

- It answered `UNSUPPORTED` below Android 15. On those phones it now runs over Android's older database classes, with the
  same answers: value types, column names, whole numbers of 64 bits, blobs, one statement a call, transactions and errors.
- SQLite is the phone's own, so its version differs: 3.22 on Android 10, 3.28 on 11, 3.32 on 12 and 13, 3.39 or 3.42 on 14.
  `INSERT … ON CONFLICT DO UPDATE` needs 3.24 and `RETURNING` 3.35.
- On Android 10 to 14 one query returns up to 64 MB of rows and is refused with `INVALID_ARGS` beyond that. The limit is the
  plugin's own, not the phone's: read more rows a part at a time, with a `LIMIT` in the query.
- On Android 15 a query that found no rows was refused with `INVALID_ARGS`. It answers with its columns and no rows now, as
  on the other platforms.
- On every Android a statement is what its first word says, whatever stands before it. Android 15 and later took a comment
  that ends in `**/` for the statement, so `/** off **/ PRAGMA foreign_keys = OFF` changed nothing and said nothing, and rebuilding a
  table after it deleted the rows that point to it. `query("PRAGMA foreign_keys = OFF")` did the same without a comment.
- On every Android a transaction ends as on the other platforms: `BEGIN` inside `BEGIN` is refused, `ROLLBACK` works after a
  `COMMIT` that a foreign key refused, and closing a database after `INSERT OR ROLLBACK` no longer ends the app. After a
  statement that a deferred foreign key refused, every later call failed until the database was closed. They work now.

This changes the Android shell, so it reaches phones with the next store build. Installed apps go on taking web updates and
answer `UNSUPPORTED` there as before, which `sqlite.isSupported()` tells.
