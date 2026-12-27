---
"akanjs": patch
---

On a page the server draws, a page opened with `router.push` right after two `router.back()` stays open, over the page
the second one lands on. In Chrome the second back took the visitor off it again.
