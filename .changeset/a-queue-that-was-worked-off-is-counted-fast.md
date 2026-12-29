---
"akanjs": patch
---

On SQLite, a queue that was worked off is counted fast again. An index with a condition, as
`{ where: q.empty("sentAt") }`, holds the rows that still wait. When the server had last counted it while nearly every
row waited, SQLite went on taking it for as large as the table and read the whole table for a count or an insight of the
few rows left, often for as long as the table did not grow tenfold: 122 ms among 400,000 rows, for 20 that waited. The
server now looks once a minute whether such an index has emptied, and the same count takes 0.1 ms.

This is for tables of 10,000 rows and more, once fewer than 1,000 rows are left in the index. When the queue fills
again, to 4,000 rows, the server goes back to what it had counted, within a minute as well. Lists read as before.
