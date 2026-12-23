---
"akanjs": patch
---

Uploaded images can no longer take a server's memory. A picture of one colour weighs a few KB and decodes to a gigabyte,
and every file of an upload was decoded at once for its blurred placeholder. The decodes of a process now share a budget
of 120 million pixels, about 480 MB: ordinary photos are still decoded side by side, large ones wait their turn, and an
image over the whole budget is stored with its size and without a placeholder. `shrinkRefImage` draws on the same budget
and returns such an image as it came.

An app that has the `util` library should take this version of `srvkit/getImageAbstract.ts`, `srvkit/imageDecodes.ts`
and `srvkit/shrinkRefImage.ts`. Its own code that decodes an image a visitor sent should do so inside
`ImageDecodes.run(pixels, decode)`.
