---
"akanjs": patch
---

The RSC worker is replaced at its memory, render-count or route-module limit on a busy server too. It was replaced only
if no page was rendering at the moment it was measured, once a minute, and again five seconds later, so under steady
traffic it never was: the worker grew past `AKAN_RSC_WORKER_MAX_RSS_MB` until the container ran out of memory, which
failed every page under way.

- After `AKAN_RSC_WORKER_RECYCLE_GRACE_MS` (5 s) a new worker starts and takes the new renders, while the old one
  finishes what it was sent, for up to 30 s, and then stops. No request fails for it.
- A worker that dies fails only the renders it held, not those of the worker beside it.
- Readiness stays `ready` through a replacement, as the renders that arrive while the new worker starts are held for it.
