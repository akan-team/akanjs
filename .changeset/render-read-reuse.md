---
"akanjs": minor
---

A query can be answered from a recent answer instead of a request. `fetch.setRenderReuse(ms)` turns it on for the queries a page's render starts, and `{ reuseMs }` on a call (`FetchPolicy.reuseMs`) names any other query. Both are off by default, so nothing changes until an app sets one.

A native app draws each page's chain of layouts anew, so their reads were sent again for every page it opened. Measured on a production app on a Galaxy S23 with a 30-second window: opening and leaving a pushed screen three times sent 32 requests instead of 68.

What is held is dropped by a write (unless it passes `keepsReads`), a subscription's or a message's event, a credential change, and `router.refresh()` in a native app, whatever its scope. What can be stale within the window is therefore only what someone else changed without an event. Each caller gets its own copy, an answer that lands after a write is not kept, and at most 200 answers are held.

Only a query a render starts before its first `await` is a render's query: a browser cannot follow a render across an `await`, so later ones need `{ reuseMs }`. The server, and a page rendered on it, are not affected.

Upgrading needs no step.
