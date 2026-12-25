---
"akanjs": patch
---

On Postgres, servers that start together and build or replace indexes no longer hang or fail, with one exception: behind a pooler with a single connection, a second server that starts during a build of more than `poolerTimeoutMs` (60 seconds) ends with the pooler's error and comes up at its next start. Two servers could end with "deadlock detected", or wait for each other for ever behind a pooler such as PgBouncer. A build that waits for a server that waits for it now gives way and is done again afterwards, and a start that waits longer than ten seconds says in the log for which process. An index that is replaced while a backup or a long report runs no longer holds up every read and write of its table until that ends.

Behind a pooler, a build takes a second connection for its lock if there is one. If there is none it takes one, as before, and the log says so: a pooler with a single connection for the app lets everything else wait while an index is built. More connections (`default_pool_size` of PgBouncer) avoid that and the exception above.

API-compatible: the pool of the Postgres adaptor gains `patiently`, and its `end` takes an optional argument.
