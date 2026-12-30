---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

fix: a module called `page`, `ui`, `webkit`, `srvkit` or `common` passes `akan verify`

`akan create-module page` made a module whose own files `akan lint` then refused: the rules for the code in an app's
`page/`, `common/`, `ui/`, `webkit/` and `srvkit/` folders also took `lib/page/` for one. They now apply to these folders
directly under an app or library.
