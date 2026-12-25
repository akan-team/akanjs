---
"akanjs": patch
---

When a model's search index has to be written again, after a text field or a leading index field changed, its rows can be found all the while. Before, the index was emptied first and filled again: on a large table a search found little or nothing for minutes, and on SQLite the emptying held the database in one long step: 20 seconds for a million rows. Rows that read as before are no longer written again.

A search index no longer stays wrong for ever after a roll back. When a start was killed while it wrote an index anew and the release before it came back, or when a release searched no field of a model and the next one searched the same field again, the start took the index for current: rows were missing, and new rows were not found. Such an index is now written anew.

An index that 4.0.0 has already left like this is put right by the first start on SQLite, which writes every index anew once. On Postgres it is not: run `DELETE FROM "_akan_meta" WHERE "key" LIKE 'search:ref:%'` once, then start a server again. It writes the indexes anew, and searches go on finding rows meanwhile.
