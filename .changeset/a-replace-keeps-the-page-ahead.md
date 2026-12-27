---
"akanjs": patch
---

In an app, `router.replace` on a page the visitor has gone back to keeps the page ahead, as the browser does. Before, a
forward from there opened that page with nothing under it, and the next back did nothing.
