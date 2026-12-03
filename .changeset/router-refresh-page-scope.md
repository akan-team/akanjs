---
"akanjs": minor
---

`router.refresh({ scope: "page" })` renders the page again and leaves its layouts as they are. A plain `router.refresh()` is unchanged: it asks the route's guards again and reruns every layout and the page.

In a native app each page draws its own chain of layouts, so a refresh reran all of them: measured on a production app on a Galaxy S23, one refresh of a home screen sent 8 to 12 layout reads beside the page's own, and a chat that refreshes on every arriving line sent 43 to 59 requests a message. Asked for the page alone, the layouts keep what they drew, their reads are not sent, and the guards' verdict is kept, since a change only the page shows does not move the session they read.

On the web one request answers the whole route, so there the scope is a hint and the route is fetched as before.

Upgrading needs no step. A router an app passes in itself (`RouterInstance`) now receives the options as `refresh(options?)`; one that ignores its argument keeps working. `RefreshOptions` is exported from `akanjs/client`.
