---
"akanjs": patch
---

Six kinds of write that were lost, or stored as something else, are made or refused with a name.

- **An update below an empty object is made.** `updateOne({ id }, { "stat.city": "Seoul", "counts.x": inc(1) })`
  answered `modifiedCount: 1` and stored nothing once `stat` or `counts` held `null`, which the first `save()` of a row
  writes for every optional field that is empty. The object is now made, as it already was where the field was missing.
  `pull` and `unset` leave a `null` as it is. A path below a list, an id or a single value (`"tags.0"`, `"title.x"`) was
  lost the same way and is refused with `invalidQuery`.
- **NaN, an infinity and an invalid date are refused on every write**, with 400 `base.error.invalidField` and the
  field's name. They were stored as `null`, also in a field that may be empty and inside an object, a list or a `Map`.
  `create({ avg: total / count })` with a `count` of 0 now fails: write `count ? total / count : 0`. An update by query
  no longer sets a required field to `null`, nor unsets one that has no default to read instead.
- **A row that already holds such a `null` works again.** It reads the field's default, so one row no longer fails the
  whole list, and it can be saved and removed.
- **A row that lacks a value its field insists on can be saved for another field.** A required enum without a `default`
  reads as `""`, which is none of its values, and so does a text whose `validate` refuses `""`. Saving or removing such
  a row, usually one from before the field existed, failed with 400 `base.error.invalidField`. The document goes on
  reading `""`, and the row goes on without a value there until something writes one.
- **An upsert's new row holds what the filter compares with.** Dates, lists, objects, `q.eq()`, the parts of `q.all()`
  and dotted paths were left out, so a counter for each day inserted a new row on every call. So did a filter on a path
  below a list, an id or a single value (`{ "items.kind": "a" }`), which no row meets: it is refused with `invalidQuery`.
- **A value a unique index refuses is a `duplicateKey` error**, 409 with `base.error.duplicate` ("email is already in
  use.") on SQLite and Postgres alike. It was a 500 with the driver's own error. Code that tests a failed write for
  `SQLITE_CONSTRAINT_UNIQUE` or `23505` tests `AkanError.is(error, "duplicateKey")` instead; the error names its
  `model`, `index` and `fields`, and never the value. A transaction of Postgres whose work caught one stores nothing, as
  before, and ends with that same error.

A missing value in an answer is told as `Missing value for "avg" (Float)`, without the source of the class.

API-compatible: `DuplicateKeyError` and `DuplicateKeyRefusal` are new, `Err` takes the key `base.error.duplicate`, and
`openParents` of `SqlDialect` is optional.

API-breaking: `SQLITE_CONSTRAINT_UNIQUE` and `23505` no longer reach a `catch`. Test
`error instanceof DuplicateKeyError && error.index === "<index>"` (from `akanjs/service`), or
`AkanError.is(error, "duplicateKey")` for any index.
