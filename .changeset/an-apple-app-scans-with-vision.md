---
"akanjs": patch
---

In an iOS or macOS app `Scanner` and `useBarcode` of `akanjs/ui/Barcode` read codes with Vision, the reader Apple built
into both systems, and no longer load the decoder in the page. It looks at eight pictures a second, off the page's own
thread. `native: { permissions: ["barcode"] }` brings the new plugin `barcode` by itself. An app that only calls
`read()` can name `native: { plugins: ["barcode"] }` instead and asks for no camera.

The plugin is native code: it reaches people with your next build for the store. Until then, on Android, Windows and
Linux and on the web, everything goes on as before.

API-compatible: a new plugin, and the permission `barcode` names it.
