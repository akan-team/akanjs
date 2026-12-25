---
"akanjs": patch
"@akanjs/devkit": patch
---

A report over many rows no longer has to stop every other request while it reads. `for await (const tasks of this.Task.find(query).batches(500))` reads the documents 500 at a time and lets waiting requests run between two batches. SQLite answers on the server's own thread, and a plain `find` reads all its rows in one statement, so one of 100,000 rows still holds everything up while that statement runs. The whole read takes about twice as long in batches, so keep a plain `find` for lists of a few hundred rows.

The rows are those that matched when the read started, in the order the `find` asks for. `sort`, `skip`, `limit`, `select` and `withRemoved` apply as they do without it. A row removed meanwhile is left out.

API-compatible: `batches` is a new method of what `find` returns.
