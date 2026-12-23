---
"akanjs": patch
"@akanjs/devkit": patch
---

A Postgres that accepts connections and answers nothing no longer leaves calls waiting without end.

- When nothing sent to Postgres has been answered for 5 seconds, the server logs in on a separate connection. If that is
  not answered either within 15 seconds in all, what waits for Postgres answers 503 `databaseUnreachable`, or
  `databaseUnanswered` for a write that was sent, and later calls are refused at once until Postgres answers again.
- A statement or a wait for a lock that takes long goes on for as long as it did before, because Postgres still answers
  logins.
- `database.postgres.hangTimeoutMs` sets the 15 seconds. `0` waits without end, as before.

On upgrade nothing needs to change. While a single long statement runs and nothing else is answered, Postgres sees one
extra login every 5 seconds, which `log_connections` shows.

API-compatible: `PostgresDatabaseConfig` gains the optional `hangTimeoutMs`.
