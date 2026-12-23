---
"akanjs": patch
---

A sorted list whose filter has a range or a list of values on another indexed field is fast whether no row matches or
every row does. SQLite cannot tell how many rows a range meets: a list of what is due sorted by another field read the
whole table when little was due, and one in the default order, `findOne`, `exists` and an update of one row sorted every
match when nearly all rows matched. Both ways are now tried a little further each time until one of them ends, and the
page is read that way in one statement: the same rows, in the same order. On Postgres, a first page of a wide range is
read along its sort instead of sorting every match.

Nothing is added to a list of any other shape. One of this shape sends a few short statements first, which a request's
trace and the statement report count like any other. Where neither way is short, as for a tenth of a large table that
holds only its oldest rows, trying both takes up to about five times as long as the better one did.

The query plan check no longer asks for the index of a range that already has one, and still names a field beside it that
has none.

API-compatible: `DocumentDatabaseOwner` gains the optional `narrowsByIndex(sql)`, and a database without it reads lists as
before; `StatementPlanner` gains the optional `leadsIndex(table, path)`, and `QueryCompiler.compile` an optional second
argument.
