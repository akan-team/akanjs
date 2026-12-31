---
"akanjs": patch
---

`load<Model>Many(ids)` fails with the error of the read behind it, as `load<Model>(id)` does. When the database refused or was away, it answered a list that held the errors in place of the documents, so the next line failed instead, with `doc.set is not a function`, and the caller got a 500 that named nothing. A missing or removed id still gives `null` in its place, and the docs now say so.
