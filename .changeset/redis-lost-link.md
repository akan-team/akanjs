---
"akanjs": patch
---

A Redis connection for the cache and the job queue that was dropped without a word is back after about 5 seconds
instead of up to 16. When a call has waited for its 3 seconds, the server asks Redis on a new connection, and an answer
there means the old one is lost. A Redis that hangs keeps its connections, as before.
