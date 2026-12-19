---
"@akanjs/language": minor
"@akanjs/vscode": minor
---

The language server and the editor extension read the module convention from `akanjs/common`'s `moduleConvention`, the owner `akan sync`, `akan doctor` and `akan lint` read: which `lib/` folder is a database module, a service or a scalar, which files each kind owns, and which files are generated. `@akanjs/language` exports `WorkspaceIndexHost`, which both run on, and the extension skips every dot directory when it indexes a workspace, as the language server does, not only `.akan`.
