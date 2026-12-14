---
"akanjs": patch
---

`createQueryLoader` keys a query by the JSON of its key values, no longer by the values joined with nothing, so
`{ a: "1", b: "23" }` and `{ a: "12", b: "3" }` stop sharing a key and one caller no longer gets the row another
query matched. `createArrayLoader` queries its keys with `oneOf`, not `has`: `has` with the whole key array as its
operand matched nothing against a real store, so the loader answered empty lists. It groups the rows by membership
when the field is an array, and compares keys as strings, as `createLoader` does.
