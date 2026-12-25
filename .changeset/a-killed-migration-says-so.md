---
"akanjs": patch
---

`akan migrate` and `ops migrate` say more when a run was killed or a release was taken back. A run refused for the lock is told how long a killed one still holds it. `list` shows a run cut off between two batches as `partial` instead of `pending`, and names the migrations applied here that this release does not carry, with `uncarried` in `--json`.

API-compatible: `MigrationRunner.uncarried()`, `MigrationLock.heldFor()` and the type `UncarriedMigration` are new, and the second argument of `MigrationLedger.state()` is optional.
