---
"akanjs": patch
---

In a client-rendered app, a page opened just as `router.refresh()` is called no longer shows that it failed before its
guards have answered. Such a page went on as its guards had let it in before the refresh. If the session was over by
then, its reads were refused, and it showed the failure view with the retry button, where the visitor stayed even when
the guard meant to send them to the sign-in page. Its guards, and those of its layouts, are now asked again before it
shows that it failed. A visitor they send elsewhere never sees the failure, and one they let in sees it then. A page
that does not fail is shown as before, at the same moment, and its guards are not asked again.
