---
"akanjs": patch
---

`router.getDestination()` says where the app is going: `{ href, pathname, path, searchParams }` of the address the last
`push` or `replace` is loading, or of the page on screen once nothing is. `router.getPath()` and `window.location` keep
the old address until the new page is drawn, so two quick moves that each added a query value dropped the first. Write
the second one from this, in a store, a handler or anywhere else outside a component; `usePendingNavigation()` stays the
way to draw it.

A `shallow` move made while the server is still rendering the same path no longer cuts that render off and leaves its
query in the address of a page that never saw it. It loads the page with the address it was given instead, and takes the
history entry the first move would have made.

API-compatible: `router.getDestination()` is new.
