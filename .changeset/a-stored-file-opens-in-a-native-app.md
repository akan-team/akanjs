---
"akanjs": patch
---

In a native app, `PdfViewer`, `Lottie` and the image cropper of `libs/util` and a picture in the `Markdown` of
`libs/shared` load a file from local storage. They asked the app's own page for its stored address, such as
`/api/localFile/getBlob/…`, and got nothing: `PdfViewer` said "Failed to load PDF file." They now ask the app's server,
the one `setServerOrigin` switched to included, as `Image` does. A web page on its server keeps the short address, and a
file stored before the app got its own API prefix is found there too. The change comes with `akan update-library util`
and `akan update-library shared`.
