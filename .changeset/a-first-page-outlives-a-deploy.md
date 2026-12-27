---
"akanjs": patch
---

A page that a deploy caught while it loaded no longer stays dead. The server that wrote it was gone before the browser
asked for its scripts, and the server that answered has only those of its own version: the page was shown, and no press
did anything, until the visitor reloaded it. It now loads itself again, once for each version.

API-compatible: no name or option changed.
