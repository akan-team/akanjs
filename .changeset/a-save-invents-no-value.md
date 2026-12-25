---
"akanjs": patch
---

Saving a document no longer stores a value nobody chose. A row without a value in a required field that declares no default reads as `""`, `0` or `1969-12-31`, and the next save of any other field stored that. A migration filling the field in where it is empty then skipped the row, and one moving the field moved the invented value over the real one. Such a field now stays empty in the row until something sets it, and it reads as before.

If a release that added or renamed a required field ran before its migration was applied, look for rows holding `""`, `0` or `-1` there. A document read from a row without a value in a required enum field can also be saved twice, which was refused with "Field is not nullable".

API-compatible: what a document reads as, and what `create`, `set` and `update` write, stays the same.
