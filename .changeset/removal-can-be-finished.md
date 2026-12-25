---
"akanjs": patch
---

A removal that fails halfway goes on with the rest and throws the first error, and calling `remove<Model>(id)` again
removes what is left. Before, the first error left every later `removeRef` and `removeWith` child live, and nothing
could reach them again: the second call threw `NoDocumentError` and stopped there.

- The second call still ends in `NoDocumentError`, since the row itself is gone, and runs neither `_preRemove` nor
  `_postRemove` of that row. So `AkanError.is(error, "documentNotFound")`, of `akanjs/base`, tells that nothing
  of it is left; any other error means that something still is.
- That also holds for a row that a write without hooks removed, such as `removeMany`: `remove<Model>(id)` now removes its
  live children, and a `_preRemove` that would refuse is not asked. Refuse in a guard or in your own method before it.
- Inside `this.transaction` nothing changes: the first error ends it and takes the whole removal back.
- A removal of a model that owns others reads its row once more by its id. A repeated one reads the removed
  rows of each model below it, once for every 200 owners.
- `libs/shared`: `_postRemove` of `file` and `privFile` deletes the stored bytes in `this.afterCommit`, so a removal
  that is taken back keeps its file, and a storage that fails there is logged rather than thrown. Do the same in your
  own `_postRemove` for work outside the database.
