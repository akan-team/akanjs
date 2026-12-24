---
"akanjs": patch
---

A filter by a path through a list of objects, `{ "parts.file": fileId }`, is refused with an error that names the list. No
database looks into the list there, so the filter found no row whatever it held, `q.ne()` found none either, and
`q.empty()` found every row: a look-up before a create made the same record again and again. Keep the values to filter by
in a list field of their own and ask it with `q.has()`. A single value for a list inside an object, `{ "place.guests":
"ann" }`, was as silent and is refused too: there `q.has("ann")` works.
