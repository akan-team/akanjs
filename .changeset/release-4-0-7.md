---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Akan.js 4.0.7, a small patch. On SQLite, a list by a value that few rows have, and one over an index whose condition names several values, are read by their index. On macOS, a running server goes on finding every row when a newer release adds an index to its file.

**Upgrade notes**

Run `akan update`, `akan agent install` and `akan verify <app>`. Nothing in your code has to change. `libs/util` and `libs/shared` are those of 4.0.6: `akan update` calls them older, and the commands it names for them change only the version noted in their `package.json`. Servers of 4.0.6 and 4.0.7 can run over one database and one Redis, and the tables stay the same: to go back, `git revert` the commit of the update, run `bun install` and build again. Nothing native changed, so installed phone apps take it as a web update.

**SQLite**

- **A list by a value that few rows have, none, or most of them, is read the shorter way.** SQLite knows only how many rows a value has on average. With `schema.index({ removedAt: 1, status: 1 })`, a page of the rows that wait went through the whole table when hardly any did, and a page of the rows of one busy account sorted all of them. Both ways are now tried a little further each time until one of them ends. The newest 20 of 200,000 rows by a value that 20 of them have took 137 ms and take 0.06 ms, and the update of the newest match gains the same. A list that was read the shorter way already takes about 0.03 ms longer. An index that ends in the field of the sort, as `{ removedAt: 1, status: 1, createdAt: -1 }`, is still the best for such a list.
- **A table with an index that is not among the declared ones** is read as before. That is one made by hand, or one that a release before 4.0.1 built over a list field: `akan migrate <app> prune-indexes` drops the latter.
- **A filter finds an index whose condition says the same with a list of values.** One declared with `{ where: { status: q.oneOf(["open", "ringing"]) } }` was never read, not even for `q.oneOf(["open", "ringing"])`, and one with `{ where: { status: "open" } }` was not read for `q.oneOf(["open"])`. The same held for `q.ne()` and `q.notOneOf()`. The newest 20 of 200,000 rows took about 100 ms and take less than 0.5 ms, and a count the same. Three kinds of index gain nothing by this: one that holds more than two fifths of the rows, one that begins with a field the filter does not name or asks to be empty, other than `removedAt`, and one beside other indexes that narrow the same filter by more fields.
- **An index over a list field whose condition was written `{ tags: q.eq("x") }`** hid rows, on Postgres too. No list is one value, so the index holds none, and it answered a filter for the lists that have the value, `{ tags: "x" }`. The same went for `{ tags: null }` and `{ tags: q.eq(null) }`. Such an index is now left aside.
- **On macOS, a running server finds every row** when a newer release beside it adds an index with a condition on one value (`where: { status: "failed" }`) to the same file. Once such a server had asked for that value, it found no row for any other one, in lists, in counts and for updates, until it was started again. The SQLite that macOS brings does this; the one Bun 1.5 brings on Linux does not.

**Postgres**

- **`latestPer` gives a row once** when its filter names a value twice. `latestPer({ room: q.oneOf(["a", "b", "a"]) }, { by: "room" })` gave the newest row of room `a` two times where an index holds each room's rows by date.

**UI**

- **`RecentTime` counts seconds and minutes over midnight too** with `relative="auto"`, `relative="always"` or a function. At 00:02 a time three minutes earlier read "yesterday" or "1 day ago", since it was of another day. From an hour on, the label names the day as before. The default wording was right.

API-compatible: an adaptor of your own may say which conditions of indexes hold many rows by the new optional `crowdedOf`, and the plans it may give have one more optional method, `definitionsOf`. The compiler of filters, which an app does not construct, takes such conditions beside the schema. Existing code keeps compiling.
