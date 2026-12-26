---
"akanjs": patch
"@akanjs/native": patch
---

`print.open()` works on phones: an iPhone, an iPad or an Android phone shows the system's own print dialog for the page
or for one element of it, as a desktop app does. `print.toPdf()` works on an iPhone too, on the paper you name.
`printers` and `send`, and `toPdf` on Android, still answer `UNSUPPORTED`, because those systems always ask the person.

An app now waits up to 5 seconds for the pictures and fonts of what it prints, on desktops as well. A picture with
`loading="lazy"` that no one had scrolled to was missing on paper.

A phone app that already lists `print` gets native code by this, so it needs a new build in the store before it takes
updates again.

API-compatible: only the comments of `print` changed, and its methods keep their shape.
