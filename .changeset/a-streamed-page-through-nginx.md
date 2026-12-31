---
"akanjs": patch
---

A page with a slow part shows its shell and its loading view at once behind nginx too. nginx keeps a compressed answer back until it is whole, so behind its default settings a page stayed blank for as long as its slowest `<Suspense>` part took. A document or a navigation sent while it is drawn now carries `X-Accel-Buffering: no`, which nginx reads and does not pass on; a page answered whole from the cache is sent as before.
