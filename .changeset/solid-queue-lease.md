---
"akanjs": patch
---

The SQLite job queue renews a job's lease while its handler runs, so a job that runs longer than `queueLeaseMs` is no
longer claimed again by another replica or failed as stalled while it still runs. Every write after the run (complete,
delete, retry, fail) applies only while the row is still this worker's claim, on the same attempt; a run that lost its
lease drops its outcome with a warning instead of overwriting the new owner's state. A worker that cannot take jobs
(for example `database is locked`) logs a warning rather than raising an unhandled rejection, and a job whose payload is
not readable JSON is failed with a `lastError` instead of staying at the head of the queue and blocking every job of
its name. A live process whose handler never finishes now keeps its job, as bullmq does.
