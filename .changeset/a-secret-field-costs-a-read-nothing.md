---
"akanjs": patch
---

A model with a secret field is read about as fast as one without. Each read took every other field out of the
document one by one, by a query written anew each time. Now the database hands over the document without the secret, and
the text of the query is kept. On SQLite, with 58 fields, one document by its id took 90 µs and takes 35 (30 with no
secret), and twenty of a list 1.0 ms and now 0.4. The secret stays in the database as before, also right after a new field
or library is added.

API-compatible: `docWithout` in the `SqlDialect` of `akanjs/service` is written by the framework's two dialects alone.
