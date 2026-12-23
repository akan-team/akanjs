---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan build` of an app with many routes takes about 40% less time, and the build step of `akan verify` with it, with the
same output. What a page's components lead to is worked out once for the app instead of again for every route, and a
source file read for its imports is parsed only as far as the last of them. `akan start` gains from the second: in a
large app the first page and each edit are shown sooner.
