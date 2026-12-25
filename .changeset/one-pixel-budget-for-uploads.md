---
"akanjs": patch
---

Uploaded images are decoded within one budget of 120 million pixels a process, about 480 MB: ordinary photos side by
side, large ones in turn. An image over the whole budget is stored with its size and without a blurred placeholder.
`shrinkRefImage` draws on the same budget and returns such an image as it came.

An app that has the `util` library should take this version of `srvkit/getImageAbstract.ts`, `srvkit/imageDecodes.ts`
and `srvkit/shrinkRefImage.ts`. Its own code that decodes an image a visitor sent should do so inside
`ImageDecodes.run(pixels, decode)`.
