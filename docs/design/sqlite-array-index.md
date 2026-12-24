# An index for array fields on SQLite

Not built. This is what was measured, the design it leads to, and what has to be settled first.

## The problem

`{ users: id }`, `q.has(x)` and `q.oneOf([...])` on an array field compile to
`EXISTS (SELECT 1 FROM json_each(json_extract("_doc", '$.users')) WHERE json_each.value = ?)`. No SQLite index serves it,
so a value few rows hold is looked for in every live row, on the thread that answers every request. Postgres serves the
same filter through the GIN index of `schema.index({ users: 1 })`. On SQLite that declaration builds a b-tree over the
list's JSON text, which serves only a filter for the exact whole list.

## Measured

1,000,000 rows of about 500 bytes, 4 users and 2 tags each, SQLite of Bun 1.5.0 on a 16-core Linux machine:
`bun service/predefinedAdaptor/sql/arrayFilter.bench.ts` in `pkgs/akanjs`.

| | today | table of values, planned with statistics |
|---|---|---|
| page of 20, a user of about 40 rows | 1,338 ms | 0.01 ms |
| page of 20, a user of no row | 1,309 ms | 0.01 ms |
| page of 20, a tag of one row in 1,000 | 23 ms | 8.6 ms |
| page of 20, a tag of every row | 0.05 ms | **2,891 ms** |
| count, a user of about 40 rows | 1,190 ms | 0.01 ms |
| count, a tag of every row | 1,203 ms | 725 ms |
| 1,000 inserts, each its own transaction | 29 ms | 77 to 107 ms |
| 1,000 updates of another field | 26 ms | 22 to 35 ms |
| file, with both fields | 538 MB | 787 MB |
| filling it once | | 6.1 s for users, 3.1 s for tags |

The fourth row is why this is not a small change: always reading through the table makes the most common tag 60,000 times
slower. SQLite plans a value with the average of its column and does not know that this one is in every row.

## Design

1. **Declared, not derived.** `schema.index({ users: 1 })` on an array field builds it, the declaration that builds the
   GIN index on Postgres. A field that is only filtered keeps today's plan, and pays nothing on a write.
2. **A table beside the model's**, `"<model>__<field>"("value", "id", PRIMARY KEY("value", "id")) WITHOUT ROWID`. `value`
   has no declared type, so it compares as `json_each.value` does.
3. **Kept by triggers** on insert, delete and `UPDATE OF "_doc"`, the last only when the field's JSON changed. Triggers
   and not the store, so that raw SQL, migrations and an instance still running an earlier release keep it right too.
4. **Chosen per value.** The store first asks how many rows hold the value, up to a limit:
   `SELECT count(*) FROM (SELECT 1 FROM "<side>" WHERE "value" = ? LIMIT 1001)`. Up to 1,000 the ids are read from the
   table, `"id" IN (SELECT ...)`; past it the statement stays as it is today, which finds a page of a common value at
   once. The question reads at most 1,001 entries of one b-tree. `ListRace` settles the same kind of choice for sorted
   lists, and this belongs beside it.
5. **Filled in batches at boot**, as the search index is, and recorded in `_akan_meta` with the declaration's hash.
   Until it is whole, filters keep today's plan. Six seconds in one statement would stop the server.

## To settle first

- A count of a common value stays slow (0.7 to 1.2 s). A count that never needs the row itself could be answered from the
  table alone if it held `removedAt` as well, at the price of rewriting its entries on every removal.
- `InsightQuery`, the plan check and `prune-indexes` list indexes by `sqlite_master` and must know these tables.
- What an app does today when it cannot wait: a model of its own for the membership, `{ room, user }` with an index on
  `user`, which every database mode serves alike.
