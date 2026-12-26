---
"akanjs": patch
---

A built server that starts on a database with migrations not applied says so in one line of its log, with their names and the command: `2 migrations are not applied to this database: …`. Until now it served the new release over old rows without a word, and every renamed field was blank. It says nothing when all are applied or no row is stored, and one replica speaks for all of them. A new installation has applied none either, so it warns from its second start on, until they are applied once. It only reads, and the start does not wait for it.

API-compatible: `MigrationRunner.pending`, `Migrations.tellPending` and `RawDocumentTable.namesIn` are new.
