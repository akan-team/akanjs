---
"akanjs": patch
---

A model with a field named `error` keeps its error texts. The field's label took the place of the whole `error` group, so
every `new Err("callLog.error.notFound")` of that model showed its key instead of its text. The same goes for a field
named `query`, `sort`, `insight` or `signal`.
