---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

The build reads what a file imports and exports in one place, and each text once. An installed package whose entry is
minified (`export{a}from"./a"`) is now narrowed to the files a page uses when it is listed in `barrelImports`, and an
`eslint-disable-next-line` at the end of the line above an import silences the build's client and server check as it
silences `akan lint`.
