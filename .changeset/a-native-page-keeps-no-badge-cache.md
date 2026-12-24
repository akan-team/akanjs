---
"akanjs": patch
---

`useAppBadgeSync` of `@libs/util/webkit` does nothing in a native shell. Its page has an `app://` address the browser's
cache refuses to store under, so every return to the app ended in an unhandled error.
