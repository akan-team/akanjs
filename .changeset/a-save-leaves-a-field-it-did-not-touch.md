---
"akanjs": patch
---

A save no longer takes away what another write gave a field in the same moment, where the stored document had no value for that field yet. Two requests that each filled in another optional field of one document at once left only one of the two values, and the other was stored as empty; with `refuseOverwrite` too. What a save fills in for a field nobody gave a value is now stored only where the document still has none.

API-compatible: `mergeDocument` of a SQL dialect takes one more argument that may be left out.
