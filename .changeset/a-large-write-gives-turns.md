---
"akanjs": patch
"@akanjs/devkit": patch
---

`updateMany`, `removeMany` and the generated `remove<Filter>` and `update<Filter>(…).set()` take `{ batches: true }`. The write then goes 1,000 rows at a time and lets other requests in between, where one statement for a hundred thousand rows holds SQLite's only thread for seconds. An update of 134,201 of a million rows held it for 53.8 s in one statement and for 0.6 s at most in batches. It answers with the number of rows it wrote. Each batch is stored by itself, so a write that a restart or a failure stopped is run again and goes on with the rows that still match. A row that stopped matching before its batch stays as it is, a row the update leaves in the filter is written once, and inside a transaction the option is refused. The slow-statement warning of an `updateMany` or `removeMany` over 1,000 rows names the option. A purge clears the loader's kept documents after each batch, and no longer only at its end.

API-compatible: `DocumentBatchOptions` is new and every place that takes it is optional. `UpdateChain` gains a second type parameter with a default.
