---
"akanjs": patch
---

A page that a deploy caught while it loaded no longer stays dead. The server that wrote it was gone before the browser
asked for its scripts, and the server that answered has only those of its own version: the page was shown, and no press
did anything, until the visitor reloaded it. It now loads itself again, once for each version.

Servers of two versions behind one balancer still need it to keep a visitor on one of them, as the chart's Ingress does
with a cookie.

API-compatible: no name or option changed.
