---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A page of a production build downloads about half as many JavaScript files, and fewer bytes. `akan build` used to join
small files only where exactly the same routes load them, so an app of many alike pages still sent each of them dozens
of files of a few hundred bytes. It now joins files nearly the same routes load, up to 128 KB of minified code a file,
where the requests saved outweigh the code some page then loads unused; no page is given more than about 5% of its own
code that way.

In a large app (91 routes) the page used most went from 179 files to 85 and from 928 KB to 902 KB as served, the
heaviest one from 231 to 120 and from 1,090 KB to 1,061 KB, the median one from 42 to 29. On this site (203 routes) the
median page went from 35 files to 25 and from 257 KB to 253 KB.

A small change to one module leaves the files of the others as they were: the plan follows which routes load a module
and its rough size, never a name that changes with its content.
