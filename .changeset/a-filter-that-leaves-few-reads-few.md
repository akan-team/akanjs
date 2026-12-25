---
"akanjs": patch
---

A list that leaves out most rows, with `q.ne` or `q.notOneOf` on a field that has an index, reads only the few rows that stay. "Not done, not open and not waiting" at a million rows read the whole table: 1.2 seconds on SQLite, where nothing else is answered meanwhile, and 110 ms on Postgres. It takes 0.3 ms and 1.3 ms now. Where most rows stay, the page is read along its sort as before, and finding that out costs 0.1 to 0.4 ms on SQLite and one or two short queries on Postgres. The rows and their order are the same.
