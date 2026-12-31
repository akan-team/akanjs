---
"@akanjs/devkit": patch
"akanjs": patch
---

`akan start` takes in a package that was not installed when it started. After a `git pull` that brought a new dependency, the pages stayed away even once `bun install` was done, until some file was saved. The dev server now names `bun install` in the terminal and on the page a browser shows, and starts again on its own once the package is there. A package that a later build lacks is named in the terminal: the last good pages stay, and a save after the install builds the page.
