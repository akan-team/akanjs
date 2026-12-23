---
"akanjs": patch
---

A page of a large app is drawn seconds sooner under `akan start`, the first one above all, and the dev server holds about
half the memory it did. In development React sends the server stack frames of every element, and whoever reads the page
rebuilds each frame by evaluating as many blank lines as its line number: with a generated pages bundle of several hundred
thousand lines that came to hundreds of megabytes for one page, in the server and again in the browser. Frames of that
bundle, which name no source file, are no longer sent; the log of a failed render still has its whole stack.
