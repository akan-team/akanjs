---
"akanjs": patch
---

A list that leaves out most rows, with `q.ne` or `q.notOneOf` on a field that has an index, reads only the few rows that stay. "Not done, not open and not waiting" at a million rows read the whole table: 1.2 seconds on SQLite, where nothing else is answered meanwhile, and 110 ms on Postgres. It takes 0.3 ms and 1.1 ms now. Where most rows stay, the page is read along its sort as before, and finding that out costs 0.1 to 0.4 ms on SQLite and one or two short queries on Postgres. Where just the newest rows are left out, a page on SQLite can take up to four times as long, as it does for a range. The rows and their order are the same.

On Postgres, a page of the newest rows in a range, such as `q.gt`, no longer passes all older rows first where only the newest ones match: 0.9 ms in place of 70 ms at 400,000 rows. On SQLite, a condition on `createdAt` or `updatedAt` whose value is a text of digits, beside another range on the same field, now holds the same rows as everywhere else.

API-compatible: `QueryCompiler` has one more method, `indexOrder`.
