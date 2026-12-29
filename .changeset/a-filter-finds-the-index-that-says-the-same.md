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

An index that holds more than two fifths of the rows gains nothing by this, and is read as before.

An update of the newest match is made by its id alone on SQLite. Beside an index of another field in its filter, it
read every row that index led to.

In a field of any kind (`Any`), a filter for an object is no longer answered by an index whose condition names the text
that spells it.

API-compatible: an adaptor of your own may say which conditions of indexes hold many rows by the new optional
`crowdedOf`, and the compiler of filters, which an app does not construct, takes them beside the schema.
