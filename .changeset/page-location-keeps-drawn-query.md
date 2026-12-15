---
"akanjs": patch
"@akanjs/devkit": patch
---

`usePageLocation()` on an SSR page keeps the query the page was drawn with while a navigation loads. The store's
`searchParams` moves at the press, as its `path` does for `activeClassName`, so from a press until the next page
draws it holds that page's query. `usePageLocation()` followed the store once its query left the one the document
loaded with, which after the first navigation was every press. A page then drew its last render's props beside the
next page's query until that page arrived. It now keeps its own query until the next page draws, and still follows a
shallow `router.push` or `router.replace` at once.

A shallow change, or a back between such entries, made while a navigation loads now ends that navigation's pending
state at once: `usePendingNavigation()` turns `null` and `pendingClassName` leaves the link. Before, both stayed
until the navigation it cut had settled.

**Upgrading.** No code change is needed. A component that reads `st.use.searchParams()` beside its page's props
reads `usePageLocation()` instead, so it does not mix them while the next page loads.
