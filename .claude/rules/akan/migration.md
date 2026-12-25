---
description: Data migrations under script/migration: table() writes, plan hashing and resumable applies.
paths:
  - "apps/*/script/migration/**"
  - "libs/*/script/migration/**"
---

<!-- akan:generated -->

# Data Migrations

A change that reshapes stored documents ships a migration (`akan verify` warns without one):
`akan create-migration <name> <app>` writes `script/migration/<yyyyMMddHHmm>_<name>.ts`, a default-exported
`migration(title)` from `akanjs/server`. `akan migrate <app>` runs it locally, `bun main.js ops migrate` in an
image; `check` counts rows without a required field.

- The new code reads both shapes until every environment has applied it — a deploy serves traffic first.
- Write only through `table(refName)`, never a service (it runs the model's hooks), a document or raw `sql`: none
  reaches the change log a rollback reverts. Call nothing outside the database.
- `plan` reads only and must hash the same on unchanged data: a timestamp, `createId()` or random value in it makes
  every `apply --expect <planHash>` refuse as `planChanged`.
- Past about five seconds on SQLite, an apply's one transaction makes the live server's writes fail. Take
  `.config({ transaction: false })`, which commits each `rewrite` batch and resumes a `partial` run from the top of
  `apply` — so a second run must change nothing (a `where` the new shape no longer matches). On Postgres a batch is
  one statement unless `fn` queries.
- `$ne` leaves out rows whose path is missing or `null` (match them with `{ path: null }`; `$exists: false` misses a
  stored `null`); `find`, `count` and `rewrite` include removed rows unless `{ withRemoved: false }`; a `table()` write
  leaves `updatedAt` alone.
- Erasing a value (a leaked secret) takes `.irreversible("<reason>")`: the change log keeps the old value otherwise.
- A desktop app's server runs none until `native.desktop.server.migrate`: its start then applies what is left.
- Throw a plain `Error` an operator can act on. Never edit a migration an environment has applied — write another;
  delete it once each has, desktop computers too, and no rollback needs its `.rollback(fn)`.
