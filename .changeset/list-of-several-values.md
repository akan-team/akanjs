---
"akanjs": patch
---

On Postgres, a page filtered by several values of a field, such as tasks that are open or blocked, newest first, reads through
the index on that field and the sort (`{ removedAt: 1, status: 1, createdAt: -1 }`). It used to read and sort every match, or
the whole table: the first 20 of a million rows take 3 ms instead of 234.

It holds for a filter with one such list, of up to 20 texts or numbers, whose other fields are in the same index. Past 2,000
rows, counted as the values times the end of the page, a page is read as before.
