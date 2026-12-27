---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

A filter that compares a list field with one value is named. `{ tags: q.eq("old") }` finds no row and
`{ tags: q.ne("old") }` finds every one, a row with that tag too, because a list as a whole never equals one value. The
answers stay as they are, and the log says it once for each field and operator, with the condition to write:
`{ tags: q.has("old") }`, or `q.not({ tags: q.has("old") })` for the rows without it. A later version refuses such a
filter. `akan verify` names it in the files you changed, and `akan quality scan` everywhere, as `akan.query.list-equal`.

`removeMany`, `removeOne` and `purgeMany` refuse one that would let them reach every row, because they took the very rows
that the filter meant to keep. An update goes on: marking a row as read by `{ readBy: q.ne(userId) }` with `addToSet` is
right on every row.

API-breaking: in a removal write `q.not({ tags: q.has(value) })` for the rows whose list does not hold the value;
`q.ne(value)` on a list fails there now.
