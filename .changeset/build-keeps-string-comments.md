---
"akanjs": patch
---

The published `akanjs` package no longer loses code that only looks like a comment. Stripping comments for the package ran a second, line-based pass that took a line inside a template string starting with `/*` for the start of a block comment, and removed everything up to the next `*/`. In the embedded native sources this cut the Linux installer scripts, so `akan build-desktop --installer true` wrote the AppImage and then failed with "head is not defined" before writing the tar.gz. It also removed `//` lines from two generated scripts. Comments are now found from the parsed source alone, and the build fails, naming the file, if stripping would change any token of a file's code.
