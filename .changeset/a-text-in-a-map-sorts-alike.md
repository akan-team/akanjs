---
"akanjs": patch
---

On Postgres, a text at a key of a `Map` or at a place in a list is put in order as one in a field of its own, and as on
SQLite: `sort: { "names.ko": 1 }` and `{ "tags.0": q.gt("Z") }` followed the language the database was made with, so the
same list came in another order, and a range held other rows, than on SQLite and in a live list. Equality is unchanged.

An index over such a path is built anew once, at the first start on Postgres, and serves until then.

API-compatible: no declaration changes.
