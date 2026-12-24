---
"akanjs": patch
---

A page paints before its large picture is in. React writes the preload of an `<Image priority />` above the stylesheet,
and over one HTTP/2 connection a server sends what was asked for first, so on a slow phone the whole page stayed blank
behind that picture. Every page now names its stylesheet in a `Link` header (`rel=preload; as=style`), which the
browser reads before the document. A CDN that turns such headers into early hints sends it sooner still.
