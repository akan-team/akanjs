---
"akanjs": patch
---

A server on SQLite, the default database, goes on answering while one caller reads or writes a great deal. A statement
there is answered on the server's own thread, so a job that made 20,000 reads in a row held every other request, socket
and timer for more than half a second, and 20,000 creates held them for several. Between two statements such a caller
now waits until the server has gone round: after 20 ms of reads, 50 ms of writes, or 100 ms inside a transaction.
Reading a list of thousands of rows waits in between as well. A request of a few statements does not wait on a server
that keeps up, and nothing has to be set. A server that stops lets such a caller come to its end first, for up to ten
seconds (one under `akan start`), and a transaction that is still open as well, also one that waits for something else:
closing under it failed with "database table is locked", and what it wrote was lost.

What another caller wrote may now lie between two reads of a long run, as it always did on Postgres. Code that reads a
row and then writes by what it read needs a transaction, a conditional update or a unique index. A loop that only
computes is still nobody's to interrupt: let others in with two immediates, one inside the other, since Bun may run a
single one before it looks at its sockets.

API-compatible: `AkanSqlClient.prepare` takes an optional second argument.
