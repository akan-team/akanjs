---
"akanjs": patch
"@akanjs/devkit": patch
---

On SQLite, a text search narrowed to one organization, room or owner reads that value's rows alone. It used to look up every match of every tenant first, so a search in the smallest tenant cost what it cost in the largest.

- It needs nothing in the app where the field already leads one of the model's indexes: `q.all({ org: orgId }, q.search(text))` with `schema.index({ org: 1, createdAt: -1 })`. The field is an `ID`, a relation or a plain `String`, held to one value or a list of up to 64.
- A search in a small model no longer reads the matches of the large models beside it.
- Two `q.search()` in one query take the time of two searches. The second used to be run again for every row of the first.

On Postgres, the text index is analysed as soon as a large model was indexed anew. Until autovacuum came round, a search in a small tenant read every tenant's matches first.

The documents found and their order stay the same. On SQLite, the first boot rebuilds the text index once from the model tables. Until every process runs this release, one that starts on an earlier release puts the old index back, so do not restart an old one after the first new one.

API-compatible: `SearchIndex.ensureRef` and `SearchIndex.join` take one more optional argument, and `SearchEngine.analyze` is optional.
