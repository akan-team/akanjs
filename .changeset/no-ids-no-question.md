---
"akanjs": patch
---

A filter that asks for one of no values, such as `{ id: q.oneOf([]) }`, is answered without the database: a list is
empty, a count 0, and a write by it touches nothing. Each `find`, `count`, `exists` and update of such a filter sent a
statement that could match no row; it now sends none, and takes 3 µs where it took 11. What is wrong with the filter is
still refused, an upsert still inserts, and an empty list inside `q.any` or `q.not` works as before.

API-compatible: `compile()` of `QueryCompiler` in `akanjs/service` says one thing more, `matchesNone`.
