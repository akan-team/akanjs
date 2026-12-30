---
"akanjs": patch
---

A form no longer offers a cleared text back that is already saved. Somebody cleared a text in an `.optional()` field, saved, and reloaded the page before the server had answered: the form then offered their unsaved changes, though the record had no text there either.
