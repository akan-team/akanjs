---
"akanjs": patch
---

A list reads the index that fits it in three cases where SQLite took one that reads far more rows. Measured among 100,000
rows:

- A filter with a list of values beside other fields, such as one person's cards in a room that are done or canceled, is
  read through `schema.index({ removedAt: 1, room: 1, owner: 1, createdAt: -1 })` also when that index leaves out rows with
  no owner (`{ where: { owner: q.ne(null) } }`). A filter that asks for a value never needs those rows. The page takes 0.3
  ms; through the index on the state it took 30. An index on a list field with such a `where` is used in the same way.
- An index you declare whose last fields are those of one of the model's sorts now ends with the id, as the index of that
  sort does. With `sort: { overdueFirst: { expireAt: 1 } }` and `schema.index({ removedAt: 1, status: 1, expireAt: 1 })`,
  the overdue rows of a rare status take 0.02 ms, where SQLite could read every overdue row, 64 ms. A unique index stays as
  it is, and so does one for a sort that ends in `createdAt` or `updatedAt`.
- A table that was empty when the server started and holds 1,000 rows since has its statistics gathered within a minute,
  where it waited for the night or the next start. Until then SQLite expects ten rows of any value, and a page of one that
  most rows hold read and sorted all of them, 146 ms instead of 0.06.

On the first boot, each index the second point completes is built once: about a second for a million rows on SQLite,
during which the boot waits and nothing else writes, and without blocking writes on Postgres. It grows by about 25 bytes a
row. An index with a `name` is replaced, and one without gets a new name: the old one is kept for instances still on an
earlier release, and `akan migrate <app> prune-indexes` drops it once none is left.
