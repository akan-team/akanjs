---
"akanjs": patch
---

On SQLite, a count, an insight, a sum, a `group` and a write by query read a large table by an index that does not name `removedAt`, as `schema.index({ project: 1, status: 1 })`, where the average project has up to about an eighth of the rows. Each of them read every live row of every project, and other requests waited for it. In a table of 200,000 rows and ten projects a count takes 40 ms instead of 75, and that of a project of four rows 0.01 ms. A page in the order of such an index takes 0.02 ms instead of 90 in a table of one to three projects.

One project that holds most of a large table pays for it, as SQLite knows the average alone: with 80 % of 1.5 million rows its count takes 2.8 s where it took 0.5 s, and that of each of the 29 others 0.02 s instead of 0.5 s.

API-compatible: a database takes one more optional method.
