---
"akanjs": patch
---

On SQLite a text search beside another condition no longer takes seconds. For each row that condition left, SQLite could
ask the search index again, and look at every match each time. With 24,000 rows a search among 300 ids took 2.5 s on a
Linux server and 3.5 to 5 s on macOS 26, and one within a tenant's last months 5 s and more. They now take about 5 ms and
under 25 ms. It met a list by relevance or by date, a list read whole, a count and a group. The search among ids was slow
once Akan had counted the rows of a table, the one within a range until then: that is done at a start and every night. The
rows that are found and their order are the same. Postgres is asked what it was asked before.

API-compatible: no call has another shape.
