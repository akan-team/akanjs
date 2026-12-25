---
"akanjs": patch
---

In `libs/shared`, a remote server a user disconnects stays disconnected when its token was being renewed at that
moment. The renewed token is handed back to the other server.
