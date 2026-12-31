---
"@akanjs/devkit": patch
"akanjs": patch
---

`akan start` takes in a package that was not installed when the build failed. After a `git pull` that brought a new dependency, the pages stayed away even once `bun install` was done, until some file was saved. The dev server now names `bun install` in the terminal, restarts on its own when the package is there, and says the same on the page a browser shows while the server cannot start.
