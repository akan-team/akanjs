---
"akanjs": patch
---

On SQLite, a new search index is written beside the old one and takes its place when it is whole. This is what happens at the first start on a database of 4.0.0, and after another tokenizer is set. Before, the old index was emptied first, so searches missed rows until the new one was filled, on this server and on a server of the earlier release beside it. Taking the update back at that moment left the holes until the earlier server was started once more. Now searches find every row all the while, also on that server after the update is taken back. Until the new index is in place the file holds both, so it needs room for a second one. Where the disk has too little for that and a reserve (5% of the database, at least 32 MB), the server keeps the old index, which goes on finding every row, and each start logs a warning that names the room it needs. If the disk runs short while the new index is written, the server gives it up. The old index is read from the disk in small steps before it is removed, since a removal that has to wait for the disk could hold the server until the gateway restarts it. An old index of more than 512 MB, or of more than a quarter of the memory, is left to the next start: until then the file holds both, and the log names the table and its size once. An index with little text, up to about 250 short rows, is written by the start itself, as before.

While another process holds the database locked, a server that fills an index in the background no longer has its own saves wait for minutes behind the fill: they are refused after the usual 5 seconds and are let past the fill as soon as the lock is free. A stop at that moment no longer waits for the lock.

A server that stops on a full disk now closes its SQLite files, the database as well as the one of the cache and the queue, and logs one line. Before, the stop ended with the error `SQLITE_FULL` and left the file open. The last writes are in the `-wal` file beside the database then, which the next start reads: do not delete it.

On Postgres, when a model's search index is written again, a search trigger that has the right name and does something else is now replaced as well. Before, it was recognised by its name alone.

API-compatible: `SqliteDatabase` has the new methods `patiently`, `disk` and `renameTable` and `PostgresDatabase` a new method `holdsTriggers`. `SearchEngine` and `SearchIndexOwner`, whose members changed, are exported by no package entry, and no app passes an engine of its own.
