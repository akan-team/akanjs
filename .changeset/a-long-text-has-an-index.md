---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

A text too long for an index of Postgres is refused with a 400 that names the field, `valueTooLong` with
`base.error.tooLong`, and no longer with the driver's own error, a 500. Postgres takes about 870 letters of any
language in an index, and every sort of a model has one, while SQLite takes a text of any length, so such a write failed
only after an app moved to `cluster` mode. `akan verify` of an app that declares `cluster`, and each start in that mode,
warn of the indexed `String` fields without a `maxlength` that fits, and name the longest one that does. A new index
that a stored text keeps from being built is refused by the names of the index and the field.

In `libs/shared`, `accountId` and `phone` of a user take 800 letters at most.

API-compatible: `ValueTooLongError` is new, and a start problem gains the optional `isWarning`.
