---
"akanjs": patch
---

In an iOS or macOS app `Scanner` and `useBarcode` of `akanjs/ui/Barcode` read codes with Vision, the reader Apple built
into both systems, and no longer load the decoder in the page. It looks at eight pictures a second, off the page's own
thread. `native: { permissions: ["barcode"] }` brings the new plugin `barcode` by itself. An app that only calls
`read()` can name `native: { plugins: ["barcode"] }` instead and asks for no camera.

In an iOS app `useBarcode().scan` opens the system's own scan screen, with its hints, zoom and frame around the code. It
answers as before: the first code, or `null` once it is closed or another page opens. An iPhone older than the XS, and
one whose camera was refused, gets the page's screen. For a look of your own put `Scanner` into a page.

`read()` finds a black code on a transparent ground now, such as a QR code saved as a PNG, on the web too. It answered `[]`
for one.

The plugin is native code, so an iOS app gains Vision and the scan screen with its next build for the store. Phone apps
that are already installed go on getting your web updates and read codes in the page as before.

API-compatible: a new plugin, and the permission `barcode` names it.
