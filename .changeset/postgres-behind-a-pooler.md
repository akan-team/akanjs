---
"akanjs": patch
---

A server recognises at boot that it reaches Postgres through a pooler such as PgBouncer, says so in the log and works
with one in transaction mode without any setting.

- Statements are sent unprepared, as `prepare=false` in the URL did. Without it, calls could wait without end. A pooler
  that tracks prepared statements (`max_prepared_statements`) saves a round trip with `prepare=true` in the URL, which is
  kept as written.
- When the pooler has had no connection to Postgres for anything asked in 60 seconds, what waits answers 503 and the next
  calls are refused at once until it has. `database.postgres.poolerTimeoutMs` sets the time; `0` waits for as long as the
  pooler lets it.
- A lock that an index build left on a connection of the pooler no longer stops the next start, which frees it once it has
  gone unused for 30 seconds.

`POSTGRES_INSIGHT_URL` must still reach Postgres itself, or a pooler in session mode.

API-compatible: `PostgresDatabaseConfig` gains the optional `poolerTimeoutMs`.
