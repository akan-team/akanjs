---
"akanjs": patch
"@akanjs/devkit": patch
---

A SQLite app backs itself up. With `AKAN_BACKUP_SCHEDULE="0 3 * * *"` in its environment, the server takes a snapshot
every night in a process of its own, puts it into the folder or the `s3://` bucket that `AKAN_BACKUP_TARGET` names, and
keeps the newest seven, or as many as `AKAN_BACKUP_KEEP` says. Of several replicas one takes it. An older backup is
removed only after the new one was read back from that place and matched, so a full disk, a damaged database or a bucket
that refuses costs none. Such a failure is an error in the log and reaches `option.setErrorReporter` as
`internal:akan:backup`. `bun main.js ops backup` takes one at once with the same settings. Without the variable nothing
changes.

`ops snapshot --uploads` lists the uploaded files of a server that keeps them on its own disk, each with its size and
hash, sealed like the database. The scheduled backups always hold that list. `ops restore` then says which uploads are
missing, and `bun main.js ops uploads <manifest>` reads them all and names each one that is missing or changed. The
files themselves are not in the backup: go on copying them, or let the bucket keep its own copies. A server of 4.0.0
restores a snapshot with such a list, and says nothing of the uploads.
