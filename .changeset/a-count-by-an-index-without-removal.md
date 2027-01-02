---
"akanjs": patch
---

On SQLite, a count, an insight, a sum, a `group` and a write by query read a large table by an index that does not name `removedAt`, as `schema.index({ project: 1, status: 1 })`. Where a project held many rows, each of them read every live row of every project: 90 ms instead of 20 ms in a table of 200,000 rows and ten projects, and 80 ms instead of 0.1 ms for a project of four rows. Other requests waited for it. So did a list in the order of such an index in a table of one or two projects.
