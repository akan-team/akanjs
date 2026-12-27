---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

A desktop app that prints files or raw bytes without a dialog says so in its config:

```ts
native: {
  plugins: ["print"],
  desktop: { print: { sendFile: true, sendRaw: true } },
},
```

`sendFile` is for `print.send({ file })`, such as the PDF of a label. `sendRaw` is for `print.sendRaw`, the commands of a
till's receipt printer or of a label printer. Without its setting the call answers `NOT_ALLOWED`, and the message names
the setting. `print.open`, and `print.send` for the page or one of its elements, work as before.

API-compatible: `sendFile` and `sendRaw` are new in 4.0.3, so no stable version changes. An app that uses them from a
4.0.3 release candidate adds the setting.
