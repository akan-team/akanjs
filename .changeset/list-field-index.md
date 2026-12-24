---
"akanjs": patch
"@akanjs/devkit": patch
---

`schema.index({ removedAt: 1, members: 1, createdAt: -1 })` on a list field now finds the rows that hold one element, on
SQLite and Postgres. `{ members: userId }`, `q.has`, `q.oneOf` and a `q.any` over several such lists used to unpack the
list of every live row. A page in the order that follows the list, a count, totals, and an update or a removal by such a
filter now read the rows of that element alone.

What to do: declare the list where a filter asks it for an element, after the fields the filter always names. The query
plan check of a dev server and of signal tests prints the line. One list of plain values or ids per index. A list of
embedded documents, a `unique` index and one that names the list behind `id` stay as they were.

The entries live in a table beside the model's, `_has_<model>_…`, kept by triggers, so raw SQL, imports and an instance
that still runs an earlier release keep it too. The first start fills it from the rows already there: for a second at
most before the server answers, then in the background in short steps, going on where it was after a restart. Filters are
answered as before until it is whole. Each distinct element of a live row is an entry to write. On SQLite a raw `INSERT
OR REPLACE` into a model's table leaves the entries of the row it replaces: write `ON CONFLICT DO UPDATE`.

An index that already names a list field does this from this release on, with no change to the declaration. Its old index
over the text of the list is kept with a warning until `akan migrate <app> prune-indexes`; run that once no instance of
an earlier release is left. On Postgres a new database no longer refuses a row whose list is too long for that index,
which was some hundred ids; an existing one stops refusing it after `prune-indexes`.

API-compatible: `StatementPlanner.listsValues` and `DocumentDatabaseOwner.schemaName` are optional, and nothing is
removed.
