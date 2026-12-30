---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

fix: a field that has the name of a document's own method is refused by `akan add-field`, and named where it fails

A stored model with a field called `set`, `save`, `refresh`, `isModified`, `toJSON` or `toObject` passed every check.
Then most reads and saves of its documents answered 500 with "Attempted to assign to readonly property", and nothing
said which model or field it was. `akan add-field` and `akan add-enum-field` now refuse these names. They also refuse
`constructor` and `prototype`, which no document can be saved with, and `id`, `createdAt`, `updatedAt` and `removedAt`,
which every stored model already has.

For a model written by hand with one of the six method names, the server warns when it starts, and the read that fails
names the model and the field.
