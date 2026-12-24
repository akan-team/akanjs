---
"akanjs": patch
---

Moving an app's data into Postgres takes about a sixth of the time. `DocumentTransfer.importFrom` sent every row in a
statement of its own and waited for each; it now sends 500 at a time. 20,000 rows take 1 s instead of 5 to 8 with the
database on the same machine, and the further away the database is, the more it saves. Moving into SQLite takes as long as
before.
