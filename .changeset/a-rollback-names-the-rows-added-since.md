---
"akanjs": patch
---

The rollback of a data migration says which rows were added since the migration began. They are not in its change log, so
they keep the shape the app stored them in, and an older release may read their new fields as empty. The answer has
`added` beside `runs`, with the number of rows for each table and the `createdAt` they begin at, and the text of
`akan migrate` and `ops migrate` says the same below it.

API-compatible: `MigrationRollbackResult` has one more field, `added`. What was there keeps its form.
