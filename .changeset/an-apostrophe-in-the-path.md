---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A workspace in a folder with an apostrophe (`Kim's work`) builds and starts. Bun loads no macro from such a path, so
there Akan's generated files take theirs through a small file in `~/.akan/macros`. Where the home folder has an
apostrophe too, `akan build` and `akan start` stop before any work and say to move the workspace. `akan doctor` reports
such a path, since an import of your own `with { type: "macro" }` still cannot load from it.
