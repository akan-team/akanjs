---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan build` and `akan verify` say which line makes pages load every module's client code. A client file or a store that
picks a name at run time used to cost the pages holding it their split in silence; `akan quality runtime` knew, if you
asked. Now one warning (`akan.runtime.whole`) gives the file and line, how many pages, how many KB (brotli) each, and
what to write instead. The cost is measured: the build bundles the pages once more as if the line were readable. Where no
page would be at least 4 KB smaller, nothing is printed.

A layout part shared by many pages no longer pulls a page to the whole runtime only because most of the pages holding it
are whole. The build now measures both ways and keeps the smaller.
