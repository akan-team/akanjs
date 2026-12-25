---
"akanjs": patch
---

Behind a pooler such as PgBouncer, a start that ends its own index build, or a connection that still has the lock of a
server that is gone, looks at that moment whether it is still so. It went by its look before, and could end the statement
or the connection of another client that the pooler had let in between.

A start that waits for the lock of an index to replace goes on once another server has replaced it, also if a server of
4.0.0 has left that lock behind.
