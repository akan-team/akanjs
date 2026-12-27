---
"akanjs": patch
---

In the `multiple` database mode on SQLite, every server knows within a minute what one of them counted of a table. Only
the one that counts looked for it, so after an import or a migration the others went on reading a list by an empty
field through the wrong index until they were restarted.
