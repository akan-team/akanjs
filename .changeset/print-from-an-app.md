---
"akanjs": patch
"@akanjs/native": patch
---

A desktop app prints the page, or one element of it, with the new `print` plugin (`akanjs/client/native/print`).
`print.open()` shows the system's print dialog, `print.printers()` lists the printers, `print.send()` prints without
asking, on a paper size in millimetres if one is given, and `print.toPdf()` writes a file. `open` works in a browser
too; phones answer `UNSUPPORTED`. An app that does not list the plugin is built as before.

On a desktop `releaseFile` now deletes a copy the app made for the page (a PDF, a picked file, the picture of an
external view), as it does on phones. Before, the copy stayed on the disk until the next start. A person's own file is
never deleted. A desktop plugin marks its copy with `ctx.registerFile(path, mime, { temporary: true })`.

API-compatible: a new entry, `akanjs/client/native/print`, and an optional third argument of `ctx.registerFile`; what
was there works as before.
