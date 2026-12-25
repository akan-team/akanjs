---
"akanjs": patch
---

A purge of many rows by a condition without an index no longer reads the table again for every 1,000 rows it deletes. It finds up to 10,000 rows at a time and deletes them in the same small batches. Rows that other writes changed or purged in the meantime no longer end a purge early: it looks again, so two workers that each take one row at the same moment both get one. Where ten looks in a row delete nothing though rows match, as when a trigger keeps them, it answers with the number it deleted and warns in the log how many are left.
