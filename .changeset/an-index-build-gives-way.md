---
"akanjs": patch
---

On Postgres, a start that builds or replaces indexes no longer hangs or fails beside other servers. Behind a pooler such as PgBouncer it could wait for ever for a server of 4.0.0 that waited for it, or fail after a minute when many indexes used up the pooler's connections. A build that waits for a server that waits for it now gives way and is done again afterwards, and a start that waits longer than ten seconds says in the log for which process. An index that is replaced while a backup or a long report runs no longer holds up every read and write of its table until that ends.
