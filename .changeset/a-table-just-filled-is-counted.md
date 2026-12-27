---
"akanjs": patch
---

After `akan db-import` or a migration that wrote 1,000 rows of a table or more, lists, counts and searches on that table
are fast from the first request. A database plans a read by what it last counted in a table, and right after such a
write that is out of date: with a million rows, 20 rows of one owner took 0.3 to 0.7 seconds instead of a few
milliseconds. Postgres counts by itself within about a minute. SQLite did so only at the next start or in the night, and
a second server on the same file could go on with the old figures until it was started again. The import and the
migration now have those tables counted as their last step, which takes under a second for a million rows. If that
fails, a warning is logged and the import or the migration stands.

On Postgres, an index a release adds to a table that already holds rows is used well from that start on. Until now
Postgres knew nothing of the values in it before a tenth of the rows had been written, which in a quiet table may be
never.

On SQLite, a table that has grown to ten times its size is counted again within a minute.

API-compatible: `DatabaseAdaptor.rowsWritten` is optional, and the other names are new.
