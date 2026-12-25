---
"akanjs": patch
"@akanjs/devkit": patch
---

A server lives through its Postgres going away, and says so.

- A connection that ended while a transaction was open could end the whole server process ("null is not an object
  (evaluating 'socket.write')"), for example at every restart of Postgres under load. It no longer does.
- When a transaction's connection ended, what was left of its body went on outside the transaction and was stored on its
  own. Those statements are now refused, so a transaction is stored whole or not at all.
- While Postgres refuses connections, a call that needs it answers 503 `databaseUnreachable` with `Retry-After: 1`, where
  it answered 500. One statement every quarter of a second tries it again. Those that come while it runs hear its
  outcome, within 250 ms, and the others are refused at once.
- A write whose connection ended before the answer came is 503 `databaseUnanswered`, without `Retry-After`: it may be
  stored, so nothing sends it again by itself. The same holds for a mutation whose handler had begun when the database,
  the cache or the queue went away: what it wrote before that may be stored, so its 503 names no wait either.
- After an outage statements could wait up to 30 seconds for a connection the driver could no longer open. Reads and
  writes now come back with the first connection Postgres accepts.
- When Postgres gives out no more connections, calls are served by those the server already has.
- A `lock_timeout` set in `POSTGRES_URL` is answered as 503 `databaseLocked`.

If you matched a driver error such as `CONNECTION_CLOSED` or `ECONNREFUSED`, match
`DatabaseUnavailableError.is(error, "databaseUnreachable")` from `akanjs/service` instead; the driver's error is its
`cause`.

API-breaking: what `PostgresDatabase.getConnection()` returns no longer has `client`, the postgres.js instance, because
the server now keeps one per connection. Send statements with its `execute` and `prepare`.
