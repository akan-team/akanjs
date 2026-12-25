---
"akanjs": patch
---

On Postgres, dropping an index that no declaration builds any more now waits for a server of 4.0.0 or 4.0.1 that builds
another index of the same table. The two could wait for each other before, until Postgres ended one of them with
"deadlock detected".

API-compatible: the database adaptor's `dropIndexConcurrently` takes the declared indexes of the table as a third, optional
argument.
