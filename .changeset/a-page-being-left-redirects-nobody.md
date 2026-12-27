---
"akanjs": patch
---

In an app, a page that calls `router.redirect` after the visitor has pressed back no longer takes them along. While its
back animation played, it still counted as the page they were on.
