---
"akanjs": patch
---

Behind PgBouncer with too few connections, a server that built an index gives its lock back also where the connection that holds it is busy for some seconds. It stayed there, and the next server that wanted an index of that table waited half a minute. An index that is built counts as built although the connection ends, or the pooler has none to give, just as the lock goes back. That takes ten seconds at most, and a warning names the index whose lock may have stayed.
