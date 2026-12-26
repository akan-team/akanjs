---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan verify` says what is wrong in a tsconfig that its lint refuses, and where. An option TypeScript 7 removed, such as
`baseUrl`, ended the lint of an app with "Invalid tsconfig" and no more, at a line of the app's own tsconfig that holds
nothing wrong, once for each app and library. It is reported once now, in the tsconfig that sets it, with what to write
there. The line also says that the rules that read types skipped the files of that tsconfig: the first `akan verify` after
the mend can find more in them.
