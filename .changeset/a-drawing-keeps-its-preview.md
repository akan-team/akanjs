---
"akanjs": patch
---

In `libs/shared`, a drawing in the rich text editor keeps its preview under the enforced script policy. The preview was
made by a call that compiles text at run time, which the policy refuses in production, so whole fonts were stored with
the drawing. It is now drawn on a canvas, at twice its size, and without an image the browser may not read. It can be
saved once the drawing tool is there; a press on Save before that dropped the preview.
