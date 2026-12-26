---
"@akanjs/devkit": patch
"akanjs": patch
---

Under `akan start`, a save could be missed for good: the page stayed old until the next save. macOS reports a saved file
seconds late or never in the first second of a watch and while its own file service is busy, and only such a report made
the dev server look at the files. It now also looks by itself every two seconds, less often in a very large workspace, so
that it takes about a fiftieth of one processor at most. A dev server that goes to sleep after five idle minutes no
longer takes a save of that moment as already built, and a report of an older write no longer wakes it.
