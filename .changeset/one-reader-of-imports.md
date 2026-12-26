---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

The build reads what a file imports and exports in one place, and each text once. Three forms are read right now. A
minified package entry (`export{a}from"./a"`) listed in `barrelImports` is narrowed to the files a page uses. An
`export type *` in a barrel no longer counts as bringing values. An `eslint-disable-next-line` at the end of the line
above an import silences the build's client and server check, as it silences `akan lint`.
