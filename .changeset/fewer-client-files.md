---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A page of a production build downloads fewer JavaScript files. `akan build` now cuts the client code by which routes load
it, joins the small files the same routes load, and keeps each file's name the same until it or a file it loads changes.
In a large app the heaviest page went from 525 files of its own code to 118, and from 1,148 KB to 855 KB; in the
framework's own two apps the median page went from 31 to 17 and from 38 to 14. No page got larger by this step, and
`akan start` is unchanged.
