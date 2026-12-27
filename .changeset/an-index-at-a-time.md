---
"akanjs": patch
---

On SQLite, a new version that adds several indexes to a table of a thousand rows or more builds them one after the
other, each in a step of its own. It used to build all of them in one step, and a server that runs beside it could not
write until the last was done: with 400,000 rows and four new indexes a write waited up to 2.1 seconds, and now 0.9.
The start itself takes longer, 2.5 seconds instead of 2.1 in the same measurement. A start that is broken off goes on
with the next index, and servers that start together share the work. A unique index comes first, so where the rows
refuse the only one, the table is left as it was.

In the `multiple` database mode, every server now knows within a minute what one of them counted of a table. The others
never took it over, so after an import or a migration they went on reading a list by an empty field through the wrong
index until they were restarted.

API-compatible: a database owner may count a new index as soon as it is built; the method is optional.
