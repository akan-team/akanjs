---
"akanjs": patch
---

Behind PgBouncer with too few connections, a server that built an index gives its lock back also where the connection that holds it is busy for some seconds. It stayed there, and the next server that wanted an index of that table waited half a minute.
