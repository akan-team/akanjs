---
"akanjs": patch
---

A sorted list whose filter has a range or a list of values on another indexed field is fast whether no row matches or
every row does. SQLite cannot tell how many rows a range meets, so such a list (`dueAt` up to now, newest first) walked
the whole table along its sort when few rows matched, and `findOne`, `exists` and an update of one row sorted every match
when many did. Both ways are now tried a little further each time until one of them ends, and the page is read that way
in one statement: the same rows, in the same order. On Postgres, a page of a wide range is read along its sort instead of
sorting every match.

Nothing is added to a list of any other shape. One of this shape sends a few short statements first on SQLite and one on
Postgres. Where the matches are many and also lie at the far end of the sort, the two ways are equally long and the list
can take up to about three times as long as before.

The query plan check no longer asks for the index of a range that already has one, and still names a field beside it that
has none.

API-compatible: `DocumentDatabaseOwner` gains the optional `narrowsByIndex(sql)`; a database without it reads lists as
before.
