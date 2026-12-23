---
"akanjs": patch
---

`q.empty("field")` reads through an index on the field. On both databases it compiled to a test of the JSON type, which
no index holds, so a list or a count of the rows without a value read every live row. Over 100,000 rows on SQLite, a
count costs 0.01 to 9 ms instead of about 300, and a page where few rows match under 1 ms instead of 80 to 790.
`q.missing("field")` narrows by the same index first. Both match the rows they did.

An index whose `where` holds `q.empty()` on a field of the document is rebuilt once, at the first boot of this release:
its condition is now the one the query sends. On Postgres that is beside the one in use, and on SQLite it holds the
write connection while it runs. An index with `q.empty("removedAt")` alone, or with `q.missing()`, stays as it is.

API-compatible: `SqlDialect.empty` takes the kind of the path as an optional second argument.
