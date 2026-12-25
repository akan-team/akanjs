---
"akanjs": patch
"@akanjs/devkit": patch
---

A filter finds the same rows on SQLite, on Postgres and in a live list, also where a field has no value.

- **A `null` in a list is left out of it.** `q.notOneOf(["done", null])` finds the rows that have a value other than
  `done`, as Postgres answered it for a field of the document; on SQLite the `null` emptied the result. What `q.oneOf()`
  finds does not change: a `null` in it matched nothing. Two cases let the rows without a value in and no longer do: a
  `null` beside whole objects on SQLite, and `q.oneOf([null])` beside an element of an indexed list field. `q.notOneOf()` of
  nothing but `null` throws, so that no update or purge by it reaches every row; an empty list still means every row. The
  rows without a value are found by `q.empty()`. `$in` and `$nin` of a migration's filter read the same.
- **A range from nothing is refused.** `q.gt`, `q.gte`, `q.lt`, `q.lte` and `q.between` throw for `null`, `undefined`,
  NaN and an invalid date. SQLite found no row for them, and `q.gt` and `q.gte` on Postgres every row that has a value.
  Where a cursor may be absent, leave the condition out: `q.when(cursor != null, { score: q.gt(cursor) })`. `undefined`,
  NaN and an invalid date are refused in `q.eq`, `q.ne` and `q.notOneOf` as well, and left out of `q.oneOf`.
- A live list with `q.not()` no longer shows a row without a value that is gone after a reload. The same filter left such
  a row out of the first read. A condition on a path below a list field (`"items.kind"`) reads the same in both as well: it
  finds no value there.
- `q.not()` over a whole object leaves out the rows without one on SQLite, as on Postgres.
- `.skip(n)` without `.limit()` works on SQLite, where it was a syntax error.
- `q.oneOf()` over a list field takes more than 1,000 values on SQLite and reads each row's list once, not once per
  value. `q.any()`, `q.all()` and a list of objects take as many. On Postgres a list of objects over a list field is asked
  in one subquery: 1,200 of them took over ten seconds.
- `q.lt(Infinity)` and the like compare on Postgres as they do on SQLite.

An index whose `where` holds a list with a `null` in it is built again at the next start.

API-compatible: `isNoValue` and `operandProblem` are added to `akanjs/document`, and `SqlDialect.arrayHasAny` is optional.
