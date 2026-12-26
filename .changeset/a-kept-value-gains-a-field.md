---
"akanjs": patch
---

A value kept with `memory(...)` is read after its scalar gained a field. Every entry written before the deploy was
refused with `Missing value for "flag" (Boolean)` until it expired, a declared default or not, and a new list was refused
too. An entry that lacks a field now reads the field's default, an empty list for a list, and `null` for an optional
field, as a stored document does, in a scalar inside a scalar, a list or a `Map` as well. A new `String` with
`default: ""` reads as `""`, where it came back as `null`.

A required field without a default is still refused, and the message names the memory:
`A value in memory "sessions" of "chat" cannot be read. Missing value for "late" (String)`.

The same holds for the arguments of a job that waited in the queue over a deploy, which failed, and for `persist` and
`session` state in the browser, which fell back to its whole default. What a caller sends is checked as before.

An optional `Map` field without a value can be read again: a kept value or an answered scalar that held one failed with
`Object.entries requires that input parameter not be null or undefined`.

API-compatible: `deserialize` takes one more optional option, for the framework's own use. Nothing is removed.
