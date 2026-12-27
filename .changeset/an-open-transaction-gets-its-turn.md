---
"akanjs": patch
---

On SQLite a transaction no longer stops halfway while one request of the same server reads on and on. A long run of
reads and an open transaction take turns on the server's thread, and depending on when each began to wait, the reads
always went first: the transaction stood still until they ended, and every other write waited behind it. A write from
another connection to the file, such as a server beside a migration, was refused after 5 seconds with `The database is
locked`. The transaction now goes on after the reads that were waiting before it.
