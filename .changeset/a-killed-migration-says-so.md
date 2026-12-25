---
"akanjs": patch
---

`akan migrate` and `ops migrate` say more when a run was killed or a release was taken back. A run refused for the lock is told how long a killed one still holds it. `list` shows an apply that was cut off between two batches as `partial` instead of `pending`; on SQLite so does one that has been in a single batch for over a minute. A rollback that was cut off still shows `applied`: run it again. `list` also names what was applied here, whole or in part, and is not in this release, with the time and the build that ran it, and as `uncarried` in `--json`. Where you deleted old scripts on purpose, that line needs nothing from you.

API-compatible: `MigrationRunner.uncarried()`, `MigrationLock.heldFor()` and the type `UncarriedMigration` are new, and the second argument of `MigrationLedger.state()` is optional.
