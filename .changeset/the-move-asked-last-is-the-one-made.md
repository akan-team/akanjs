---
"akanjs": patch
---

In an app, a page opened right after a `router.replace`, in the same step, is the page the visitor gets. The replace was
made after it and took its place.

API-compatible: the `noteMove` of a `RouterInstance` is handed the options of the move; one that takes nothing goes on as
it is.
