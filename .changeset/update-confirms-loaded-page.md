---
"akanjs": patch
---

An app update whose first page cannot load is rolled back (#1287). A release on trial was confirmed as soon as the first
page's container was drawn, even when the page's own module had thrown on import. Now it is confirmed once the modules of
the page the visitor lands on, and of its layouts, have loaded. A request that fails still confirms.
