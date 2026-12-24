# An index that reaches inside a list field

What `schema.index({ removedAt: 1, members: 1, createdAt: -1 })` builds when `members` is a list, on SQLite and
Postgres, and why. The code is `pkgs/akanjs/service/predefinedAdaptor/sql/members/`.

## The problem

`{ members: id }`, `q.has(x)` and `q.oneOf([...])` ask a list for one element. On SQLite no index serves that: the
filter unpacks the list of every live row, on the thread that answers every request. Postgres has GIN, which finds the
rows and gives them in no order, so the newest 20 of 50,000 are 50,000 rows read and sorted. A B-tree over the list
itself answers for the exact whole list only, and Postgres refuses a row whose entry in one is over 2704 bytes, which is
a list of some hundred ids.

## What is built

1. **A table beside the model's, `_has_<model>_<fields>_<hash>`**, with one row for each distinct element of each live
   row: the fields before the list, the element (`_v`), the fields after it, the row's id. That is also its key, so the
   rows of one element lie together in the order of what follows the list. Removed rows are not in it, which is why a
   count reads this table alone. On Postgres an index on a list alone stays the GIN one.
2. **Triggers keep it**, on insert, update and delete, on Postgres on truncate too. Raw SQL, imports, migrations and an
   instance that still runs an earlier release cannot miss it. An update that changes neither the list nor the other
   fields costs one comparison; one that changes the list writes the difference. SQLite runs no delete trigger for the
   row that a raw `INSERT OR REPLACE` replaces, so that statement leaves its entries behind.
3. **Null, repeated and unusual elements** answer as the plain filter does: `null` is no element, `1` and `1.0` are one,
   text compares by code point. Postgres keeps the first 255 characters of a long one and tests the row for the rest.
4. **The declaration is the switch.** One list of plain values or ids per index. A list of embedded documents, two lists
   in one index, a path inside a list, `unique` and a list named behind the `id` (it rides along in an index of rows,
   for SQLite to test it without opening the row) keep what they had. `where` works as on any index. No B-tree is built
   over the list any more; one from an earlier release is kept, with a warning, until `prune-indexes`.

## Filling a table that has rows

The triggers and the empty table are made in the schema step of the start. The rows already there follow by id, in steps
of about 10 ms on SQLite and 50 ms on Postgres, each one transaction that also stores how far it got. A start gives all
models of a database one second for it together; the rest runs in the background with a pause as long as each step.
Until a table is whole, filters are answered as before. A restart goes on where it was, and several processes share the
work.

After a roll back the earlier release ignores the table and its writes still keep it, so coming forward finds it whole.
A table that lost a trigger is made and filled again. A changed declaration has another hash, so another table.

## Which way a filter is read

- The page in the order of the index, with nothing left to test, comes off the side table: 20 entries, 20 rows by id.
- Anything else is a choice, as `ListRace` makes one for plain fields. SQLite has no idea that one value is in every row
  and another in 20, so `MemberReads` follows the side table, the other indexes and the walk along the sort a little
  further in turn until one of them ends or fills the page. The price is within a few times that of the shorter one.
- Postgres knows how often a value comes up and chooses in the one statement, which is planned with its values on every
  run: prepared, it would read an element of every row by the plan made for the rare ones. For a page in another order
  than the index's it is told of the walk along the sort only after a look at 512 rows filled the page.
- `q.any()` is read side by side: each alternative from its own index, a list's or a plain field's, and merged. One
  alternative without an index leaves the filter as it was.
- A count with nothing left to test is a count of the side table. Totals, groups and writes by a filter read the ids
  from it. SQLite tests the whole filter on each row again, and so does every write on Postgres.

## What else knows the tables

`InsightQuery` shows none of their columns, since `_v` is a value out of the document. The plan check names the index
for a filter on an element, for each alternative of a `q.any()`, and says nothing of a list whose index was passed over.
`akan migrate <app> indexes` and `prune-indexes` list and drop them. Unlike an ordinary index, one dropped while an
instance of the release that declares it still serves makes that instance's filters fail.

## Measured

1,000,000 rows of about 400 bytes, five `members` and two `tags` each, on a shared 16-core Linux machine with Bun 1.5.0
and Postgres 18; milliseconds before and after, the median of five pages of 20 rows, newest first, and of three counts.
`tags` is declared without an order, so its pages sort. `bun service/predefinedAdaptor/sql/members/memberIndex.bench.ts
[sqlite|postgres] [rows]` in `pkgs/akanjs` measures it again.

| Filter | SQLite page | SQLite count | Postgres page | Postgres count |
| --- | --- | --- | --- | --- |
| a member of 20 rows | 1597 → 1.3 | 1444 → 0.3 | 151 → 2.2 | 153 → 0.6 |
| a member of 50,000 rows | 1.1 → 0.7 | 1366 → 4.9 | 154 → 1.9 | 149 → 5.5 |
| a member of none | 1487 → 0.4 | 1393 → 0.2 | 156 → 1.4 | 161 → 0.8 |
| an owner or a member (`q.any`) | 1878 → 0.7 | 2581 → 0.4 | 149 → 2.6 | 143 → 2.2 |
| a tag of 1,000 rows | 29 → 19 | 1381 → 0.3 | 139 → 17 | 136 → 0.9 |
| a tag of every row | 0.5 → 1.3 | 1275 → 66 | 186 → 2.5 | 143 → 61 |
| a member of 50,000 rows, and a status | 1.3 → 1.6 | 695 → 166 | 144 → 3.5 | 147 → 175 |
| a tag of every row, and a rank of 1 in 1,000 | 28 → 148 | 925 → 1422 | 235 → 259 | 239 → 234 |
| a tag of every row, and a rank of none | 1166 → 1583 | 1019 → 1498 | 235 → 256 | 239 → 267 |

The last two are the price of looking: an element that nearly every row holds, with a condition no index serves.

- **Writes on SQLite**, a second, before and after two indexed lists of seven elements together: 7,373 → 3,822 creates,
  9,754 → 5,472 updates of a list. An update of another field and a removal did not get slower.
- **Writes on Postgres** wait for the disk: 790 → 720 creates and 771 → 737 updates of a list a second, with the
  triggers switched on and off in turn on 100,000 rows.
- **Filling** both lists took 328 s on SQLite and 198 to 220 s on Postgres, in the background. The event loop was held
  for 16 ms at the 99th percentile on SQLite, and once for 0.6 s; for 6 ms at most on Postgres. The file grew by some 60
  %.

