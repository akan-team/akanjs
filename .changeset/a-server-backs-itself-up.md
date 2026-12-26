---
"akanjs": patch
"@akanjs/devkit": patch
---

A SQLite app backs itself up. With `AKAN_BACKUP_SCHEDULE="0 3 * * *"` in its environment, the server takes a snapshot
every night in a process of its own, puts it into the folder or the `s3://` bucket that `AKAN_BACKUP_TARGET` names, and
keeps the newest seven of these backups, or as many as `AKAN_BACKUP_KEEP` says. The hour is the server's own: Korean
time in the image `akan build` writes, unless `docker: { env: { TZ: "UTC" } }` says otherwise. Of several replicas one
takes it. An older backup is removed only after the new one was read back from that place and matched, so a full disk, a
damaged database or a bucket that refuses costs none. Such a failure is an error in the log and reaches
`option.setErrorReporter` as `internal:akan:backup`. `bun main.js ops backup` takes one at once with the same settings.
Without the variable nothing changes. Name the key to seal the backups for in `AKAN_BACKUP_RECIPIENT`, or set
`AKAN_BACKUP_PLAINTEXT=1`: with neither, no backup is taken and the log says so.

Several servers may share a target: each writes to a folder of its own there, such as `myapp-main-1a2b3c4d`, and removes
only what it made itself. A database that was restored, copied or moved begins a new folder, and the backups from before
stay until you remove them. A server with `AKAN_PREVIEW=1`, as in a drill, schedules none. An older backup of which
nobody can tell whether it is whole stays too, and the log names it.

`ops snapshot --uploads` lists the uploaded files of a server that keeps them on its own disk, each with its size and
hash, sealed like the database. A scheduled backup adds that list once the database is safe. It reads new files for ten
minutes at most and goes on the next time; `AKAN_BACKUP_HASH_MINUTES` sets that, and with `0` it reads none. `ops
restore` then says which uploads are missing, and `bun main.js ops uploads <manifest>` reads them all and names each one
that is missing or changed. The files themselves are not in the backup: go on copying them, or let the bucket keep its
own copies.
