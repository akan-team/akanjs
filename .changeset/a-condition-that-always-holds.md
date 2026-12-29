---
"akanjs": patch
---

SQLite counts its tables again where a model declares an index whose condition always holds, as
`where: { createdAt: q.ne(null) }` does. No read failed there, but since 4.0.1 the server's own count, by which SQLite
chooses the index of a read, ended at such an index with `no query solution`. The table was never counted, and those
counted together with it had to wait for a later start. The log said so at every start and every night, and for an index
that begins with `removedAt` every minute.

What it cost: on a table of 200,000 rows whose indexes do not begin with `removedAt`, the newest 20 open rows of one owner
took 51 ms and take 0.07 ms.
