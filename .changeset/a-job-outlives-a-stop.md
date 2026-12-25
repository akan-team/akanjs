---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A queue job that runs while its server stops is no longer lost.

- A stop closed the database before the queue, so the running job's next read or write threw `Cannot use a closed
  database` and the job failed for good, on SQLite, Redis and Postgres alike. A stop now begins with the jobs: no queue
  job, cron or interval starts any more, and the running job is waited for while all it uses is still there, for half of
  `AKAN_SHUTDOWN_TIMEOUT_MS` at most (15 seconds, 1.5 under `akan start`).
- A job that needs longer goes back to the queue and starts over on the next server, its attempt not spent. Work that
  takes longer than that has to be safe to start twice.

On Redis (`multiple` and `cluster`) the queue now follows the rules it has on SQLite. The first two change what an app
sees:

- **`attempts` is how many times a job may run in total, also when its process is killed.** bullmq ran such a job once
  more without counting it, so one with the default single attempt could run twice. It now fails as `jobStalled` and
  goes to `onFailed`. Give a job `attempts: 2` if it is to run again after a crash. One with several attempts is no
  longer given up after its second crash.
- **`job.attemptsMade` is the number of the run, `1` during the first.** It was `0` there. A handler that adds one to it
  on Redis has to stop doing so.
- A job that fails for good is logged with its stack. It left no line.

A job can take a `Binary` argument. Bytes were stored in a form the worker refused, so every such job failed. Those
already waiting in that form run as well. An argument the worker would refuse now throws where the job is queued.

API-compatible: `QueueAdaptor.drain` and `ScheduleAdaptor.halt` are optional, so an adaptor of your own stops as it did
until it has them. `BullQueue`, `SolidQueue` and `Scheduler` have them, and `BullQueue` a `leaseMs`.
