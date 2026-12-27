---
"akanjs": patch
---

On SQLite, a new version that adds an index to a table with rows no longer slows down the server of the old version
beside it. The old one saw the new index before the figures that say what it is good for, took it for its ordinary
lists and sorted the whole table for each page: with 100,000 rows a list went from 2 ms to several seconds, until
that server was started again. The index and its figures arrive together now. A server that stops no longer keeps
the others from writing while the disk takes its last writes, which took seconds on a busy disk.
