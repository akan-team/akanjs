---
"akanjs": patch
---

The metrics tell how the queue is doing: `akan_queue_jobs{queue,state}` counts the jobs of each `process` that wait, are
delayed, run or have failed, and `akan_queue_oldest_waiting_seconds{queue}` says how long the first of them has been
due. A gateway's first replica reads them every 15 seconds. Hosts that share a queue each report all of it, so take the
`max` of them and not the `sum`.

API-compatible: `QueueAdaptor` takes an optional `stats(names)`, with the type `QueueStats`. A queue adaptor of your own
without it has no such series.
