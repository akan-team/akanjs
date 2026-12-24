---
"akanjs": patch
"@akanjs/devkit": patch
---

A filter that gives a field a whole object finds the same rows in every database mode and in a live list: those whose
object holds the same keys and values, in whatever order the keys were written. SQLite compared the text, so an object
with its keys in another order was not found, and a live list could show a row the first read had left out.

`q.has({ … })` and a bare object on a list field find the lists that hold that object. On Postgres an object found
nothing, and a list of objects also matched one that only held a part. `u.addToSet` and `u.pull` tell the objects of a
list apart the same way: on Postgres `addToSet({ a: 1 })` was dropped when the list held `{ a: 1, b: 2 }`.

On SQLite such a filter reads no index on the field; name the field inside (`"place.city"`) where one is wanted. An index
whose `where` holds a whole object is refused by `akan verify` and at boot, in every mode: name its fields one by one.
