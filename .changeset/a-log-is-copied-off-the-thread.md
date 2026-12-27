---
"akanjs": patch
---

A server on SQLite no longer stands still while its log is copied into the database file. One write in every few hundred
did the copying, 4 MB and two waits for the disk, and every other request waited with it. A thread of its own does it
now, from the first time the log fills. At 300 writes a second beside as many lists, on a disk that others used too, the
slowest list took 6 ms where it took 39, and 11 instead of 50 on a single core. With no pause between the writes, half
as many again got through. The same holds for the file of the cache and the queue.

The `-wal` file grows to some 50 MB under steady writes, where it was 4 MB, and is kept short on a disk with less than
1 GB free. What a stored write is worth has not changed: a server killed in the middle of the copying loses none.

API-compatible: only an internal class gained a member and an option.
