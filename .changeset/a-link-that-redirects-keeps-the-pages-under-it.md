---
"akanjs": patch
---

In an app, a `Link` to a page that redirects at once keeps the pages its route lays under it (`stackOn`). In 4.0.3-rc.0 to
rc.4 they were dropped, and a back led to the page the link was pressed on.
