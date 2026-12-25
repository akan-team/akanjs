---
"akanjs": patch
"@akanjs/devkit": patch
---

A save can refuse to undo another one. A document read by two servers, or by two requests at once, and saved by both
with one more entry in the same list kept only the later entry, and nobody was told. `doc.save({ refuseOverwrite: true })`
checks that each field it changes is still stored as the document read it. If one is not, it throws a 409
`base.error.changedMeanwhile`, which names the field, and writes nothing: call `refresh()`, make the change again and
save. Writes to other fields refuse nothing and stay. A save without the option is what it was.

API-compatible: `DocumentSaveOptions`, the options of a document's `save()`, adds `refuseOverwrite` to `touch`.
