---
"akanjs": patch
---

When a model's search index has to be written again, after a text field or a leading index field changed, its rows can be found all the while. Before, the index was emptied first and filled again: on a large table a search found little or nothing for minutes, and on SQLite the emptying held the database in one long step: 20 seconds for a million rows. Rows that read as before are no longer written again.
