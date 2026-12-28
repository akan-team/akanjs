---
"akanjs": patch
---

In a client-rendered app, a visitor whose session has ended is no longer left on a page that says it failed. It
happened when `router.refresh()` came just after the guards of a page being opened had let the visitor in: the page's
reads were refused, it showed the failure view with the retry button, and the redirect to the sign-in page was lost, as
it belonged to the page the visitor had just left. The page that failed now has its own guards asked once more behind
that view, and the visitor goes where they send them. If the guards let the visitor in, break or do not answer, the view
and its button stay as they are.
