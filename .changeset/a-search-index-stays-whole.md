---
"akanjs": patch
---

When a model's search index has to be written again, after a text field or a leading index field changed, its rows can be found all the while. Before, the index was emptied first and filled again: on a large table a search found little or nothing for minutes, and on SQLite the emptying held the database in one long step: 20 seconds for a million rows. Rows that read as before are no longer written again.

A search index no longer stays wrong for ever after a roll back. When a start was killed while it wrote an index anew and the release before it came back, or when a release searched no field of a model and the next one searched the same field again, the start took the index for current: rows were missing, and new rows were not found. Such an index is now written anew, also when the start that was killed was one of 4.0.0. A start that finds its own index in place writes nothing.

An index that 4.0.0 has already left like this is put right by the first start, with one exception on Postgres: an app that, still on 4.0.0, had a version in which a model lost its only text fields and a later one that gave it the same fields back. There, run `DELETE FROM "_akan_meta" WHERE "key" LIKE 'search:ref:%'` once in the app's schema, and in each one if several apps share the database, then start a server again. It writes the indexes anew, and searches go on finding rows meanwhile.

API-compatible: `SearchEngine`, which the constructor of `SearchIndex` takes, has the new method `holdsModelTriggers`, and `createModelTriggers` takes no third argument. No package exports that interface, and no app passes an engine of its own.
