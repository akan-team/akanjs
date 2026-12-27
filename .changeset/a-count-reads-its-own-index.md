---
"akanjs": patch
---

On SQLite, the server counts the entries of an index that holds only some rows (one with `where`) in that index. For a
table of up to 20,000 rows it left the way to SQLite, which could take another index and read the whole table for it, in
one statement that no request got past. On a file not yet in memory, on a slow disk, one such count of 18,000 rows of
8 KB took 4.9 s, a minute after the start of a server that had just been upgraded.

An index whose condition always holds, as `createdAt: q.ne(null)`, no longer keeps the tables counted with it from
being counted: SQLite refuses to read such an index by its name, and the count ended there with a warning. The server
now leaves the counting of that index to SQLite.
