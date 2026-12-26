---
"akanjs": patch
---

A `Map` inside a job's argument arrives with its entries. A job was kept as JSON, which writes a `Map` as `{}`, so a
handler got an empty object where the caller had filled one, on the SQLite queue and on Redis, and nothing failed. The
entries are kept now, in a scalar, in a scalar inside it, in a list and in an `Any`, and the handler gets a real `Map`,
as an endpoint's handler does. A handler that read the field as a plain object reads the `Map` instead. A job that
already waits is still read; entries that were lost when it was queued are not in it.

A `Map` whose values are scalars with a `Map` of their own lost the inner entries in more places: an endpoint's answer
and arguments, a pubsub message, and a value kept with `memory(...)`. They are kept there too.

`field(Map, { of: Int, default: () => new Map([["a", 1]]) })` typechecks. A default with entries in it was refused with
`TS5114: Instantiations of type 'FieldToValue' appear infinitely circular`.

API-compatible: `FieldToValue` names the same types as before, without the loop. Nothing is removed.
