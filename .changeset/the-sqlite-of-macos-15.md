---
"akanjs": patch
---

On macOS 15 a server, `akan start` and a desktop app that carries its server use the SQLite of the system, 3.43. There an
update by the path of a `Map` key went wrong and said nothing where the key holds a `"`, a backslash or a line break. A key
with a `"` was not written. One with a backslash or a line break was written, and the next update by it forgot what was
there. A query by such a key found no document. All of it now does there what it does everywhere else. Linux, Windows,
macOS 26 and Postgres never had the fault. An entry that was hurt stays so: `set` it on the document's `Map` and `save()`.

On a Mac an `updateOne` or `updateMany` of more than some 25 fields or keys at once is no longer refused with "parser
stack overflow".

On macOS 15 a sum in an insight is now read from an index that holds its fields, as is a far page of a list. The count of
a text search, and a filter with two searches, no longer take up to a hundred times as long there as elsewhere.

API-compatible: no call has another shape; what a database dialect may add is optional.
