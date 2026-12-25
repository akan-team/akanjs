---
"akanjs": patch
---

`bun main.js ops restore` removes what an interrupted restore left. One that was killed, or whose container was
restarted, left `<db>.restore-<time>.tmp` beside the database, as large as the database itself, and nothing removed it:
after a few tries the disk had no room for the restore that was needed. The next restore now removes such files first,
those of earlier versions too, and prints how many there were and how large. A file that another restore may still be
writing is left alone and named.

A restore on a full disk replaces nothing and says how much room it needs: `there is no room for it, and nothing was
replaced. It needs 16.6 MB in /data/sqlite, where 7.3 MB are free`. It takes its own files with it. Before, one that ran
out of room in the last step left the unpacked database behind and the disk full, so the app could not write either.

`ops snapshot` on a full disk says the same, with the folder and the room a copy takes, and still leaves nothing. A list
of the uploads that finds no room is taken away again, so the disk is not left full. The hashes kept beside the database
only save reading: where they cannot be written, the list is made without them.

Two answers say more. A key that does not open the backup is refused with the start of the public key it is sealed to.
After `uploads: 1204 of 1204 are here` the restore says that it compared sizes only, and which command reads the files.

The databases kept as `<db>.pre-restore-<time>` are never removed. Once there is more than one, the command says how
many there are and how large they are together.
