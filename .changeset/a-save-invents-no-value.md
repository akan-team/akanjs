---
"akanjs": patch
---

Saving a document no longer stores a value nobody chose. A row without a value in a required field that declares no default reads as `""`, `0`, `false` or `1969-12-31`, and the next save of any other field stored that. A migration filling the field in where it is empty then skipped the row, and one moving the field moved the invented value over the real one. Such a field now stays empty in the row until something assigns it, and it reads as before. Whatever is assigned is stored, by `doc.priority = 0`, `set()`, `update()` or a save hook, the value it read as included.

A filter such as `{ isHidden: false }`, a range, or an insight finds a row once the value was assigned, no longer because another field was saved; `q.empty("isHidden")` finds the others. Live lists judge such a row the same way. A required list, a scalar and a declared default are still written by the next save, and so is every field of a whole record handed to `update()`, as forms of a page built with 4.0.0 do.

If a release that added or renamed a required field ran before its migration was applied, look for rows holding `""`, `0`, `false` or `-1` there. A document read from a row without a value in a required enum field can also be saved twice, which was refused with "Field is not nullable".

API-compatible: `DocumentQueryEvaluator.rowViewOf` takes the same document, its parameter is only named now; documents and their types are as before.
