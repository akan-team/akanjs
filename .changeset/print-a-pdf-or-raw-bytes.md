---
"akanjs": patch
"@akanjs/native": patch
---

`print.open({ file })` and `print.send({ file })` print a PDF: its bytes, a `Blob`, or a file the app holds. `open` works
on the desktops, on an iPhone and on Android, and `send` on the desktops. A PDF keeps its own size, and is made smaller
where it is larger than the paper.

`print.sendRaw({ printer, data })` sends a receipt or label printer bytes in its own language, such as ESC/POS or ZPL,
unchanged and without a dialog. It works on the desktops, also in an app that nobody attends. On Linux `send({ file })`
and `sendRaw` need the `lp` command, from `cups-client`, and answer `UNSUPPORTED` without it.

An app that is already installed refuses these calls with `UNSUPPORTED` until its next build, and keeps taking updates:
ask `print.isSupported("openFile")`, `"sendFile"` or `"sendRaw"` first.

API-compatible: `open` and `send` take one more optional option, and the three new methods take nothing away.
