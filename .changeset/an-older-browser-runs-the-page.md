---
"akanjs": patch
---

A page works again in Safari 16.4 to 18.3, Chrome 111 to 121 and Firefox 128 to 130. It drew there and did nothing more:
lists never loaded again, sign-in failed and forms sent nothing, since every call to the server used a function those
browsers lack. Below Safari 17.4 and Chrome 119 the page did not even start, so no button answered.

What else went wrong in some of them is gone too:

- In Safari before 17 and Chrome before 113 a query left out its search arguments, so a list came back unfiltered and
  unsorted.
- Safari 16 could crash the whole page on the second page of a visit. Its module loader cannot take two parts of a page
  at once, so there they load one after another.
- In Chrome before 124 and in Safari 16.4 a call that ran out of time was taken for one the page had stopped itself, so
  it ended without a message and was not tried again. It is now `base.error.gatewayTimeout`, as elsewhere.
- In `libs/util`, `PdfViewer` shows its document. pdf.js needs Safari 18 and Chrome 126 by itself. The copy of its worker
  in `libs/util/public` is now the `legacy` build, 53 KB larger before compression.
- In `libs/shared`, the screens of a connected MCP server draw in Safari before 18 and Chrome before 126.

The oldest browsers a page runs in are Safari 16.4, Chrome 111 and Firefox 128, the ones Tailwind CSS 4 needs. The
framework's own builds are now checked against them. The floors of native apps stay where they are: iOS 18.4 and Android
System WebView 122.
