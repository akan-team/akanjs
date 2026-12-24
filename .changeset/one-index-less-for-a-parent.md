---
"akanjs": patch
---

A model with a `cascade: "removeWith"` field got an index that finds the rows of a removed parent, also where an index of
its own, or one of its sorts, already began with the same columns. That second index is no longer made: 100,000 inserts
take 1.6 s where they took 2.3 s on SQLite, and 3.4 s where they took 4.7 s inside Postgres, and a parent's rows are found
as fast. One that begins with the field alone, has a `where` or holds another field first does not stand for it, so the
index is made as before.

A database that has the index keeps it, and a boot names it with the others no declaration builds any more, until
`akan migrate <app> prune-indexes` drops it.
