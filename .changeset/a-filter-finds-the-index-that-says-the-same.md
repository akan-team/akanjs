---
"akanjs": patch
---

On SQLite, a filter finds an index whose condition says the same with a list of values. An index declared with
`{ where: { status: q.oneOf(["open", "ringing"]) } }` was never read, not even for `q.oneOf(["open", "ringing"])`, and
one declared with `{ where: { status: "open" } }` was read for `status: "open"` but not for `q.oneOf(["open"])`. Both
read the table instead. The same holds for `q.ne()` and `q.notOneOf()`. The order of the values makes no difference.

With such an index as `schema.index({ removedAt: 1, createdAt: -1, id: -1 }, { where: … })`, the newest 20 of 200,000
rows took about 100 ms and take less than 0.5 ms, and a count the same. The indexes themselves stay as they are, and
Postgres did this already.

Three kinds of index gain nothing by this, and are read as before: one that holds more than two fifths of the rows, one
that begins with a field the filter does not name or asks to be empty, other than `removedAt`, and one beside other
indexes that narrow the same filter by more fields. When most rows of a table of 10,000 or more come to meet a condition
that few met before, the server counts them again within a minute.

API-compatible: an adaptor of your own may say which conditions of indexes hold many rows by the new optional
`crowdedOf`, and the compiler of filters, which an app does not construct, takes them beside the schema.

An index over a list field whose condition was written `{ tags: q.eq("x") }` hid rows, on Postgres too. No list is one value, so the index holds none, and it answered a filter for the lists that have the value, `{ tags: "x" }`. The same went for `{ tags: null }` and `{ tags: q.eq(null) }`. Such an index is now left aside.
