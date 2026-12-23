---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan build` marks each client file of 30 KB or more so that Chrome compiles all of it while it downloads, off the main
thread. Without the mark Chrome passes over most functions and compiles each one when it is first called, which kept
the main thread of a slow phone busy for some 0.1 to 0.2 seconds longer before a page could be used. The mark is a
comment on the file's first line: 29 bytes that every other browser ignores.
