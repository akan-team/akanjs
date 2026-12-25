---
"akanjs": patch
---

On the web, Back pressed while a pushed page is still loading gives up that push and stays on the page on screen. The
push has no history entry until its page comes, so Back left the page on screen as well and landed on the one under it.
`router.back()` does the same, also on the first page of a document. The native stack did this already.
A navigation guard is not asked about such a Back, since the visitor leaves no page.
