---
"akanjs": patch
---

On SQLite, a filter that asks for one value and for an empty field, as `q.all({ room: id }, q.empty("parent"))`, is
read through the index of the value. SQLite's own statistics take an empty field for as rare as any one value, so
where nearly every row leaves it empty, such a list, count, sum or update by query went through most of the table: a
page of 20 out of 40,000 rows took 12 ms where 0.04 ms is enough, and far longer with the file not yet in memory. The
server now counts how many rows leave an indexed field empty and keeps SQLite from its index where another one gives
fewer rows. An index on a field that is seldom empty is used as before, and so is one that holds the value and the
empty field together. An index with `where: { parent: q.ne(null) }`, added against this, may go again.

The first start after the upgrade counts the tables of a SQLite database once more, in the background. In local dev
and signal tests, the `QueryPlan` warning now also names a filter that reads most of a table by an empty field because
the other field it asks for has no index.

`updateOne` by a query finds its row by an index and writes it by its id, where some filters looked for it twice.

API-compatible: a database owner may tell what it counted of an index, and a planner which indexes begin with an empty
field; both are optional.
