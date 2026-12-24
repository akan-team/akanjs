---
"akanjs": patch
"@akanjs/devkit": patch
---

A page importing from `akanjs/client/native` loads the plugins it names and no other. Using `appState` there used to add
16 KB to a page of a small app, the web dialogs and file pickers among it, and now adds 6 KB. `akanjs/client/native` is
one of the barrels every build takes apart, so an app that imports `akanjs/client/native/<plugin>` only to save bytes
can go back to the short path.
