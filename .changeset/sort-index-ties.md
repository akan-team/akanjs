---
"akanjs": patch
---

A list sorted by a field that most rows leave empty, such as a due date or a manual order, reads its page straight from the
index. Rows with the same value come back in the order of their ids, which the index of a named sort did not hold, so every
row with that value was read and sorted for one page. With the field empty on a quarter of the rows, the first page takes
1.4 ms instead of 122 at 100,000 rows on SQLite, and 2 ms instead of 1.1 s at a million on Postgres.

On the first boot, each named sort that does not end in `createdAt` or `updatedAt` builds a new index with the id at its
end, without blocking writes on Postgres. The old one is kept for instances still on an earlier release: once none is left,
`akan migrate <app> prune-indexes` drops it.
