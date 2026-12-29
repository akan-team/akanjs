---
"akanjs": patch
---

On SQLite, a queue that was worked off is counted fast again. An index with a condition, as
`{ where: q.empty("sentAt") }`, holds the rows that still wait. When the server had last counted it while nearly every
row waited, SQLite went on taking it for as large as the table and read the whole table for a count or an insight of the
few rows left, often for as long as the table did not grow tenfold: 122 ms among 400,000 rows, for 20 that waited. The
server now looks once a minute whether such an index has emptied, and the same count takes 0.1 ms.

This is for tables that held 10,000 rows or more when they were last counted. An index has emptied when it holds less
than a fortieth of those rows, or fewer than 1,000. Once a tenth of them wait again, and at least 4,000, the server goes
back to what it had counted, within a minute as well. Until then a count can take longer than before if more than about
a seventh of the table came back at once: up to 620 ms instead of 143 with all 400,000 waiting again. On tables of
10,000 to 20,000 rows a few reads that another index answers take longer, by 1 ms at most.
