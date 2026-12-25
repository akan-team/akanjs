---
"akanjs": patch
---

A declared sort that mixes directions, as `board: { pinned: -1, order: 1 }`, is read off its index. Until now its index was
written in one direction, so every page read and sorted all rows: 20 of 300,000 took 4.3 ms on SQLite and take 0.04 ms
now. The same sort the other way round, which took 59 ms, uses the same index.

- **The first start replaces that index and logs it**, under the name it has. No other index changes. On SQLite the start
  waits for it, about 0.8 seconds for 300,000 rows; on Postgres it is built beside the old one, which serves on until then. If a
  server of an earlier version starts after that, it builds the old index back, and the next new one replaces it again.
- **Servers that start together on Postgres build each index once**, and the others wait for it. Before, each of them built it
  again, and when a release changed two indexes of one model, one of the servers could end with `deadlock detected`.
- A second sort over the same fields, `{ pinned: -1, order: -1 }` beside the one above, has an index of its own now. It had
  none.
- An index of your own is written in directions too where it names the fields of such a sort side by side, behind another
  field and in the directions of that sort: `schema.index({ removedAt: 1, org: 1, pinned: -1, order: 1 })`. It also ends with
  the `id`, as indexes for a sort in one direction do. Without a `name` it is therefore a new index, and the old one stays
  until `akan migrate <app> prune-indexes`.
- A sort you pass as an object and do not declare, `.sort({ pinned: 1, order: 1 })`, could find the old index by chance and
  no longer does. Declare it in the filter's `sort`.

API-compatible: `DocumentIndexDescriptor` gains the optional `directed`, which the framework sets itself, and
`IndexColumn` the optional `descending`. `buildIndexConcurrently` and `dropIndexConcurrently` of `PostgresDatabase` take
optional values more.
