---
"akanjs": patch
---

Behind a Postgres pooler, a server start no longer fails over an index that is already built. Where the connection holding the index's lock ended in the moment after the build, before its end was noted, the start stopped with `databaseUnreachable`, and the next one went through.
