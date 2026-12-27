---
"akanjs": patch
---

A value object held in a `Map` field is answered the way one in a plain field or a list is, at every depth: in a read, a
list, a live list, a room and an MCP answer, and in the draft a form keeps. It carries what its class answers with
elsewhere and nothing beside it, and a relation in it arrives as the record it points at, where it was only the id.

Saving a form leaves such a `Map` as it is stored unless the form changed it. A changed one is written whole, as a value
object in a plain field is.

API-compatible: a field plan names one more kind, `map`. Nothing is removed.
