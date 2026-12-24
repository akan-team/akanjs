---
"akanjs": patch
---

A `Map` field may hold lists, `field(Map, { of: [ID] })`. It passed the types and was stored, and then the browser threw
`modelRef is not a function` as it read the answer, so the page went blank. An answer that nests a model as a stored
relation, and that model has any `Map` field, is sent too: it failed with `value.entries is not a function`.
