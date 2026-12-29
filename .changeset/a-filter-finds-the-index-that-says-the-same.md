---
"akanjs": patch
---

On SQLite, a filter finds an index whose condition says the same with a list of values. An index declared with
`{ where: { status: q.oneOf(["open", "ringing"]) } }` was never read, not even for `q.oneOf(["open", "ringing"])`, and
one declared with `{ where: { status: "open" } }` was read for `status: "open"` but not for `q.oneOf(["open"])`. Both
read the table instead. The same holds for `q.ne()` and `q.notOneOf()`. The order of the values makes no difference.

An index with a condition is also read where its first field is not `removedAt`, as in
`schema.index({ createdAt: -1 }, { where: { status: "open" } })`. SQLite passed it over, and a list, a count or an
update of the newest match went through every live row. A filter that asks more than the condition, on a field that has an index of its own, is read by
that index as before.

The newest 20 of 200,000 rows by such a filter took about 100 ms and take less than 0.5 ms. The indexes themselves stay
as they are, and Postgres did this already.
