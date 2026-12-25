---
"akanjs": patch
---

On Postgres, servers of this version that start together and build or replace indexes no longer hang or fail, with one exception: behind a pooler with a single connection, a second server that starts during a build of more than `poolerTimeoutMs` (60 seconds) ends with the pooler's error and comes up at its next start. Before, two servers could end with "deadlock detected", or wait for each other for ever behind a pooler such as PgBouncer. A build now looks five times a second whether a server it waits for waits for it in turn, gives way and is done again afterwards, and a start that waits longer than ten seconds says in the log for which process. A server of 4.0.0 that starts beside a build can still end with "deadlock detected" in rare cases, and comes up at its next start. An index that is replaced while a backup or a long report runs no longer holds up every read and write of its table until that ends.

Behind a pooler, a build takes a second connection for its lock if there is one, and a server that starts builds up to two indexes at once. So a pooler of two connections, or of four when two tables get an index, has none left while they are built: servers that serve at that time wait, and after `poolerTimeoutMs` their reads are refused. Five connections or more (`default_pool_size` of PgBouncer, 20 unless set) are enough for one starting server. If there is no second connection a build takes one, as before, and the log says so: a pooler with a single connection for the app lets everything else wait while an index is built.

API-compatible: the pool of the Postgres adaptor gains `patiently`, and its `end` takes an optional argument.
