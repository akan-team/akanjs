---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

fix: `akan add-field` takes a model by its light name, as the docs write a relation

`akan add-field --type LightUser` was refused as an unknown type, though a relation is best written so. The field and its
import are written now, and a light model of a library is found as well.

A relation that is not `--optional` is written with a warning: once the document it points at is removed, every list that
holds it answers 404.
