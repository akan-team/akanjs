---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

fix: a module called `page`, `ui`, `webkit`, `srvkit` or `common` passes `akan verify`

`akan create-module page` made a module whose own files `akan lint` then refused: the rules for an app's `page/`,
`common/`, `ui/`, `webkit/` and `srvkit/` folders also took `lib/page/` for one. They now look at those folders of an app
or library alone.
