---
"akanjs": patch
---

Building a SQLite table's indexes reads the statistics of that table only. On a first boot each table read those of every
table before it, so the work grew with the square of their number.
