---
"akanjs": patch
---

A purge of many rows by a condition without an index no longer reads the table again for every 1,000 rows it deletes. It finds up to 10,000 rows at a time and deletes them in the same small batches.
