---
"akanjs": patch
---

On SQLite, a list filtered by a value that few rows have, none, or most of them, is read the shorter way. SQLite knows
only how many rows a value has on average. With `schema.index({ removedAt: 1, status: 1 })`, a page of the rows that
wait went through the whole table when hardly any did, and a page of the rows of one busy account sorted all of them.

Both ways are now tried a little further each time until one of them ends, as with a range or a list of values. The
newest 20 of 200,000 rows by a value that 20 of them have took 137 ms and take 0.06 ms. The update of the newest match
gains the same. A list that was read the shorter way already takes about 0.03 ms longer. An index that ends in the field
of the sort, as `{ removedAt: 1, status: 1, createdAt: -1 }`, is still the best for such a list, and nothing changes
for it. Postgres knows its common values and is read as before.

A table with an index that is not among the declared ones is read as before. That is one made by hand, or one that a
release before 4.0.1 built over a list field: `akan migrate <app> prune-indexes` drops the latter.

API-compatible: the plans that an adaptor of your own may give have one more optional method, `definitionsOf`. Without
it, such lists are read as before.
