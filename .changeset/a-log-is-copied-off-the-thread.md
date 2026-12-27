---
"akanjs": patch
---

A server on SQLite no longer stands still while its log is copied into the database file. One write in every few hundred
did the copying, 4 MB and two waits for the disk, and every other request waited with it. A thread of its own does it
now, from the first time the log fills. While 700 MB were written to the same disk, a server with 100 writes a second
stood still for 284 to 427 ms, and now for 11 to 48. On a quieter disk the slowest list took 6 ms where it took 39, and
half as many writes again got through where they came without a pause. The same holds for the file of the cache and the
queue.

The `-wal` file grows to some 50 MB under steady writes, where it was 4 MB, and is kept short on a disk with less than
1 GB free. What a stored write is worth has not changed: a server killed in the middle of the copying loses none.

API-compatible: only an internal class gained members.
