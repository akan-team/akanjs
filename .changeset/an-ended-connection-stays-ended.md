---
"akanjs": patch
---

In `libs/shared`, a remote server a user disconnects stays disconnected when its token was being renewed at that moment.
The renewal stored the connection again, so it came back to the list with a working token. The renewed token is now
handed back to the other server instead.
