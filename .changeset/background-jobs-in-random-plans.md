---
"akanjs": patch
---

fix: background jobs whose server was killed, or that fail without a reason, reach `onFailed` in time

On the SQLite queue, a job whose server was killed on its last attempt was told to `onFailed` only once the queue ran
empty: a server busy with a backlog or a long job left it running for as long, and one that is never idle for good. It
is now told within seconds of the lease's end, however busy the servers are.

A job queued just as a second free worker of a `process` with a `concurrency` found nothing left waited up to two
seconds for its start, and now starts at once.

On Redis, a job that rejected without a reason, as `reject()` does, was not taken as failed: it stayed running until its
lease was over, and ended as `jobStalled`. It now fails like any other, on both queues with an error that says so.
