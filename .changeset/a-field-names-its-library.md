---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan add-field --type File` says which library has the model and the import to write, `import { cnst as shared } from
"@libs/shared"`. It used to name the models of the app alone.
