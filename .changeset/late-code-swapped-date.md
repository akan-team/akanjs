---
"akanjs": patch
---

A page no longer throws `modelRef.children is not iterable` when a test installs a fake clock (Playwright's
`page.clock.install()`) after the app has loaded. A clock replaces the global `Date`, and a part of the app that loaded
later declared its `Date` fields with one akanjs did not know. It happened now and then, since it took a part that was
still loading.
