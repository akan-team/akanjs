---
"akanjs": patch
---

On SQLite, a save no longer fails once with "vtable constructor failed: search_fts" while another process writes the search index of the same file anew, as a start after an update does. The triggers of a model are now replaced in one transaction, so another process sees one change instead of up to eight, and a server that runs an earlier release is spared the error as well. Where SQLite still refuses a statement because another process changed the tables at that moment, the statement is sent once more. SQLite refuses it before any of it runs, so nothing is written twice.
