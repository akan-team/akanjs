---
"akanjs": patch
---

A data migration on Postgres is about six times as fast, and its rollback about five times. The rows of a `rewrite`
batch are written in one statement and the lines of the change log in another, where each row took two, and a rollback
undoes 500 changes at a time. Rows are still written one by one when the function asks the database for each of them,
and when the patch changes a field of a unique index. On SQLite the rollback of a migration with
`.config({ transaction: false })` commits every 500 changes too, instead of every one.

API-compatible: `MigrationChanges` and `MigrationChangeLog` take one more optional setting, `MigrationChangeLog` has a
method `together`, and `DatabaseAdaptor` an optional `holdWrite`. What is there keeps its form.
