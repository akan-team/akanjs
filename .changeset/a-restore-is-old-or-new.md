---
"akanjs": patch
"@akanjs/devkit": patch
---

`bun main.js ops restore` ends in the restored data, whatever the previous database left behind. Where someone had
deleted a damaged `app.db` before the restore, its `app.db-wal` stayed, and SQLite replayed that log into the restored
file on the next open: the command said it had restored, `integrity_check` said ok, and old rows stood among the
restored ones. The same came of a restore that was killed halfway and run again, and of the `-journal` of a database on
`journalMode: "DELETE"`. Such logs are now moved aside whether the database is there or not, and each move is printed as
a `moved … → …` line after the `restored …` line, which is unchanged.

A restore that is cut short leaves the old data whole or the new, never a part of each, and can simply be run again.
The previous database takes in its own log before it is kept as `<db>.pre-restore-<time>`, so that one file holds all of
it, and it stays in its place until the restored file takes over in a single rename. On a new machine the command makes
the folder of the database, where it ended in `ENOENT` before.

`ops snapshot` and `ops restore` take the key `age-keygen` makes by itself since 1.4, whose public half starts with
`age1pq1`, beside the classic `age1…` one. It was refused with "expected an age1… key". A snapshot sealed for such a
key is opened by this version or later, or by `age` 1.3 or later. `AKAN_BACKUP_RECIPIENT` lists keys of one kind only.

A server with many models on SQLite starts faster: a table no longer reads the index records and the statistics of all
the other tables. With 360 generated models, a start on an existing database went from 1.1 s to 0.4 s, and the first
start from 1.2 s to 0.7 s.
