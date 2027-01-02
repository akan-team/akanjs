---
"akanjs": patch
---

On SQLite, a count, an insight, a sum, a `group` and a write by query read a large table by an index that does not name `removedAt`, as `schema.index({ project: 1, status: 1 })`, where the project asked for has less than an eighth of the rows. Each of them read every live row of every project, and other requests waited for it: in a table of 1.5 million rows and 30 projects a count took half a second, also that of a project of four rows. A project with most of the rows is read as before, or by the live rows where SQLite took the index for the shorter way beside many small ones, which took three times as long. A page in the order of such an index is no longer sorted from all live rows in a table of few projects.

Which projects are large comes from the sample by which Akan counts a table for SQLite. A table counted by an earlier release is counted once more by the running server, one table a minute.

API-compatible: a database takes one more optional method.
