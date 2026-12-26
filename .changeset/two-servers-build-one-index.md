---
"akanjs": patch
---

Servers of this version that start together no longer stop each other's index builds on Postgres.

When a deployed app gains an index on a table with rows, each server that starts builds it with `CREATE INDEX
CONCURRENTLY`, one server at a time. The others waited for their turn inside a statement, and the build waits for every
statement that began before it ended. So each held up the other:

- Connected to Postgres directly, one of the two failed after a second with `deadlock detected`, and its server did not
  start. When that was the one building, the next server dropped the unfinished index and began again.
- Behind a pooler in transaction mode, Postgres could not see that they waited for each other, and neither went on.

A server now asks for its turn about four times a second and holds nothing between. The first builds the index, and the
others find it built, unless a pooler's only connection is busy with that build for more than 60 seconds: they then end
with the pooler's error and come up at their next start.
