---
"akanjs": patch
---

A large SQLite table no longer stops the server while its statistics are gathered. After a table had grown tenfold, or a
release had added an index to it, the nightly upkeep read every index of the table from end to end in one statement, on
the thread every request runs on: 1.5 s for 300,000 rows in 600 MB, 4 s for 1.2 million. A table is now counted by a
sample, in reads of a few milliseconds that let others go first. The longest stop on the same 600 MB is 37 ms.

- A list filtered by a value few rows have is read through its index again where a few others have thousands of rows
  each. The old sample saw only those and took every value for one of them: 0.4 ms where it was 1.4 s.
- A table of up to 20,000 rows is still counted exactly.
- The first start after this update counts each table once more.

What building an index costs has not changed: that is one statement, at the start of the server.
