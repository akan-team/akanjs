---
"akanjs": major
---

The render worker's concurrency cap is gone. It was off unless `AKAN_RSC_WORKER_MAX_CONCURRENCY` was set, it bounded the worker's heap rather than its resident memory, and it missed its latency target under load.

- **`AKAN_RSC_WORKER_MAX_CONCURRENCY` and `AKAN_RSC_WORKER_MAX_QUEUE` are ignored.** Nothing reads them, so a deployment that still sets them starts every render as it arrives, as an app without them always did. Remove them from your env at your convenience.
- **No 503 from a full render queue.** The `renderQueueFull` and `renderQueueTimeout` codes and the busy page that reloaded itself are gone with the queue.
- **Its metrics are gone:** `akan_rsc_renders_in_flight`, `akan_rsc_render_queue_depth`, `akan_rsc_renders_abandoned`, `akan_rsc_render_queue_wait_seconds` and `akan_rsc_render_refusals_total`, and the `queueMs` field on a page's request line. `akan_rsc_renders_pending` still reports the renders a worker has not answered.
- **Nothing replaces it.** It shipped off by default, so an app that never set the variables needs no change.
