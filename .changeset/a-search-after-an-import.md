---
"akanjs": patch
---

On SQLite a text search right after an import could stop the whole server. It happened where the server had started while the table held a few rows, such as the one record written to try the app: SQLite was told of those few, and for up to a minute after the import it read the whole table again for each match. A search with 26,000 matches took over a minute, and no other request was answered meanwhile. It takes about 50 ms now.

A table of fewer than 100 rows is told of as an empty one is. It is counted once it holds 1,000, or at the next start, and a table an earlier version counted with few rows is put right at the first start.
