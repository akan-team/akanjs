---
"akanjs": patch
---

A refresh and a retry ask the server again. In the browser, two identical queries at the same time share one request, and
`router.refresh()`, the retry button of a page or a part that failed to load, and a store's `refresh<Model>` shared it
too: with a request that got no answer still open, the retry waited for that same request until its timeout, up to 30
seconds. Each of them now sends requests of its own. The queries one refresh asks for still share theirs with each
other, and whoever waited for the older request still gets its answer.
