---
"akanjs": patch
"@akanjs/native": patch
---

A page can scan barcodes and QR codes, in a browser and in an app: `akanjs/ui/Barcode`.

- `<Scanner onScan={({ value, format }) => …} />` shows the camera and reports each code once. `useBarcode()` adds `scan()`, which opens the camera over the whole page for one code, and `read(picture)`, which reads a photo without a camera.
- Install the decoder in the app that scans: `bun add zxing-wasm`. Its files come from your own server, only on a page that scans. An app that does not scan needs nothing.
- In an app, add `native: { permissions: ["barcode"] }`. It brings the camera's usage text on iOS and macOS and the camera permission on Android.
- An app that names two permissions for one device, such as `camera` and `barcode`, or `microphone` and `speech`, now tells iOS and macOS both uses. Only the last one was told.
- A code is a stranger's text. Nothing is opened by itself, so check an address before you go to it.

API-compatible: the path `akanjs/ui/Barcode`, the permission `barcode` and the error code `pictureNotRead` are new, and nothing else changes.
