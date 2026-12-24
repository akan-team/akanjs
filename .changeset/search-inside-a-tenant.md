---
"akanjs": patch
"@akanjs/devkit": patch
---

A text search narrowed to one organization, room or owner no longer reads the matches of every other one first. A search in the smallest tenant cost what it cost in the largest, on both databases.

- **SQLite:** the text index knows which organization, room or owner a row belongs to and is asked for its rows alone. It needs nothing in the app where the field already leads one of the model's indexes: `q.all({ org: orgId }, q.search(text))` with `schema.index({ org: 1, createdAt: -1 })`. The field is an `ID`, a relation or a plain `String`, held to one value or a list of up to 64.
- **Postgres:** a search is planned with its own words and tenant on every run. After a few runs on one connection, Postgres used to keep a plan made without them, which read every match of a common word. The text index is also analysed as soon as a large model was indexed anew.
- A search in a small model on SQLite no longer reads the matches of the large models beside it.
- Two `q.search()` in one query take the time of two searches. On SQLite the second used to be run again for every row of the first.

The documents found and their order stay the same. On SQLite, the first boot rebuilds the text index once from the model tables. An earlier release may run beside this one, and may start again after it, as in a rolling deploy or a rollback: it then puts its own index back, and the running new process notices, answers the same documents and reads the whole index for them until its next start.

API-compatible: `SearchIndex.ensureRef` and `SearchIndex.join` take one more optional argument, and `SearchEngine.analyze` is optional.
