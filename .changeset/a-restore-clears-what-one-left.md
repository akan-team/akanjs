---
"akanjs": patch
---

`bun main.js ops restore` removes what an interrupted restore left. One that was killed, or whose container was
restarted, left `<db>.restore-<time>.tmp` beside the database, as large as the database itself, and nothing removed it:
after a few tries the disk had no room for the restore that was needed. The next restore now removes such files first,
those of earlier versions too, and prints how many there were and how large. A file that another restore may still be
writing is left alone and named. A restore that fails while it unpacks, on a full disk for one, takes its own file with
it.

The databases kept as `<db>.pre-restore-<time>` are never removed. Once there is more than one, the command says how
many there are and how large they are together.
