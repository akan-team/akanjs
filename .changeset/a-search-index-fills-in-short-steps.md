---
"akanjs": patch
---

On SQLite, the first start of this version on a database of 4.0.0 writes each search index anew, and it no longer holds the database while it does. Before, one statement wrote the index of up to 5,000 rows: 1,337 rows with long texts took 43 seconds, after 11 seconds for the index table itself. SQLite lets one process write at a time, so a write of the server that was still running was refused after 5 seconds. Now the index is written a few rows at a time, about 50 ms each, with a pause between them for other writers.

What you see at that start: the server waits three seconds for its indexes, then goes ready without the rest and logs "Search indexes are written on behind the start; until that is done a search finds less". When it logs "The search indexes written behind the start are whole", searches find everything again. That can take minutes where there is much text. Everything else works meanwhile, and what is written meanwhile is found at once. A server that is stopped before that ends after its step, and the next start goes on; after one that was killed, the next goes on half a minute later. A server of 4.0.0 that starts meanwhile on the same file puts its own index there: everything is found, and the next start of this version writes its own again. If you take the update back before the indexes are whole, restart the server of 4.0.0 that went on running: it writes its own index at its start, and until then its searches miss rows. A database that 4.0.1-rc.11 or a later release candidate has already been on is not written again.

When an index is written again on either database, after a text field changed for example, it goes in the same short steps and the start does not wait for all of it. Its rows stay findable meanwhile: only a new or emptied index finds less. On Postgres a write to one of the rows waited for the whole statement, 29 seconds in our measurement, and now waits for one step, half a second at most.

On SQLite, writing the index anew is faster for a model whose text lies in a list of objects: the time grew with the square of the entries. A row with 300 entries took 42 ms for each search role in the list, and takes 0.3 ms.

API-compatible: `SearchIndex` has a new method `close`, and its options take `startWaitMs`. `SearchEngine`, which its constructor takes, has the new members `rowSize`, `sizesAtOnce`, `backfillRestMs`, `unindexed` and `holdsScope`; no package exports that interface, and no app passes an engine of its own.
