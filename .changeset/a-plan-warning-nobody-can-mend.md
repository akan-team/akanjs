---
"akanjs": patch
---

The query-plan check of local development and of signal tests no longer asks for an index where none would help. Once a
table held 1,000 rows, it said of reads by id, such as `getUser`, `changeUser` or the people behind a list, that they
sort their result and to "add an index the filter and sort can use". On Postgres most of what a test run printed was
that, and the one missing index stood among it. A read that takes all the rows an index found is left alone too; the
sort of a page is told of as before.
