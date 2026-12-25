---
"akanjs": patch
"@akanjs/native": patch
---

A desktop app prints the page, or one element of it, with the new `print` plugin (`akanjs/client/native/print`).
`print.open()` shows the system's print dialog, `print.printers()` lists the printers, `print.send()` prints without
asking, on a paper size in millimetres if one is given, and `print.toPdf()` writes a file. `open` works in a browser
too; phones answer `UNSUPPORTED`. An app that does not list the plugin is built as before.

API-compatible: a new entry, `akanjs/client/native/print`; nothing that was there changed.
