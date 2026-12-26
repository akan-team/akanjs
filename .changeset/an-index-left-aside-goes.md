---
"akanjs": patch
---

On Postgres, a start drops an index named `<index>_next` that an earlier start left beside a declared one. That happened when a
server was killed, or ended with "deadlock detected", while it replaced the index and another server finished the work. The
one left there stayed for good. If it was unique, it went on refusing values that the new release allows. A start does not
wait for another server that works on the table's indexes: the index then goes at a later one.

API-compatible: `DocumentDatabaseOwner` gains the optional `dropIndexLeftAside`.
