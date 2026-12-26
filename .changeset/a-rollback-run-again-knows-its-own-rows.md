---
"akanjs": patch
---

The rollback of a data migration that was cut short and is run again no longer reports rows it had put back itself as
"row changed since the migration". This happened with `.config({ transaction: false })` when the migration had written a
row more than once. The log of a rollback now says which change each of its lines undid.

Two answers read differently. `reverted` of the second run counts what the whole rollback has put back, not only its own
part. A row an app itself gave the value from before the migration is named as changed, where it counted as put back.

API-compatible: `MigrationChangeLog` takes one more optional setting, and its `append` one more optional argument. What
was there keeps its form.
