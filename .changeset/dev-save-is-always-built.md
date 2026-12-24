---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan start` no longer misses a page saved while it starts, or while it replaces its builder to free memory. The first
build had already read the page and the file watcher began after it, so the browser kept the old page, with no error,
until the next save.

A save is also handed to the build once it is written. An editor empties a file before it writes it, and a scan landing
in between built the empty page first, which could show an error for a moment, and then built the save again.
