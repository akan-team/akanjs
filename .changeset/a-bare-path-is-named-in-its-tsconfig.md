---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A `paths` entry without its leading `./`, which TypeScript 7 refuses, is reported in the tsconfig that writes it, with
the path to write: `Non-relative paths are not allowed. Write "./apps/*".` It was reported in a generated file, once for
all of them. Such entries are usual beside `baseUrl`, so whoever took that out as told met this next.
