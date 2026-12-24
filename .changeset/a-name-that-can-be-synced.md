---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
"@akanjs/language": patch
---

`akan create-application "my shop"` and `create-workspace --app my-shop` make an app that syncs: the folder and the URL
keep the hyphen, and the app's own module is `lib/_myShop`. Names that could never be synced are refused before a file is
written, with the form that works: `my_app`, `2048`, a reserved word, a name the generated files use such as `base`, and
a hyphen in the name of a library, module, service or scalar. `create-library "my lib"` makes `libs/mylib`, and
`create-module` and `create-scalar` refuse at plan time. In an app or library you already have, nothing is renamed.

`add-field` and `add-enum-field` write one text for each language the dictionary declares, not always English and Korean,
and a new module, service or scalar starts with the locales of `i18n.locales`. They also take an enum value such as
`in-progress`, edit a class written on one line, and keep a spread in the light projection. What they cannot edit is
named by the plan, before the apply.

Saving a file under `akan start` no longer drops an `as` alias, a comment or a default import beside the import it adds,
and a method, field, attribute or label called `sleep`, `st` or `from` no longer asks for one. A `<Model>.View.tsx` added
to a module, or deleted from it, updates the module's `index.ts` at once.

`export { BadgeRoot as Badge }` in a file behind a barrel builds, and a re-export inside a comment is not followed.

`akan sync` keeps the packages and libraries a file with a syntax error imports, and reads folders called `public`, `ios`,
`android`, `build` or `dist` below the app's root. A package named only in `export type { … } from` or `import("…")` types
joins `devDependencies`, so the first sync may add an entry.

A folder without an `index.ts(x)` in `common/`, `ui/`, `webkit/`, `srvkit/` or `plugin/` stays out of the generated
barrel, where it was a line that could not compile.

API-compatible: `akanjs/common/facetBarrel.ts` gains `isFacetFolderIndex`; nothing else in it changed.
