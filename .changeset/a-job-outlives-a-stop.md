---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
"@akanjs/native": patch
---

A queue job that runs while its server stops is no longer lost.

- A stop closed the database before the queue, so the running job's next read or write threw `Cannot use a closed
  database` and the job failed for good, on SQLite, Redis and Postgres alike. A stop now begins with the jobs: no queue
  job, cron or interval starts any more, and the running job is waited for while all it uses is still there, for half of
  `AKAN_SHUTDOWN_TIMEOUT_MS` at most (15 seconds, 1.5 under `akan start`).
- A job that needs longer goes back to the queue and starts over on the next server, its attempt not spent. Work that
  takes longer than that has to be safe to start twice.
- The same holds for a replica behind the gateway, a hosted app and the server inside a desktop app. Whoever stops them
  now says when it will kill them. They keep the last third of that time, 5 seconds at most, for their cleanup, put a
  job back before it, and end by themselves. The jobs of a hosted app and of a replica come to an end from the moment
  their host or gateway is told to stop, while requests are still answered.
- **On Windows a signal ends a server at once**, and with a gateway or a host its replicas and hosted apps too, so a job
  they were running is not put back. That run counts: 30 seconds later the job starts again if `attempts` allows it, or
  fails as `jobStalled`. A replica or a hosted app that a running gateway or host stops is told so without a signal, so
  its job is put back there too.
- To give jobs more time, raise `AKAN_SHUTDOWN_TIMEOUT_MS`, behind a gateway `AKAN_CHILD_SHUTDOWN_WAIT_MS` (30 seconds)
  too, and the time that systemd or Kubernetes waits. A server cannot know that last one.
- A hosted app and its host both have to be built with this version for that. With an older one the app stops as before.

On Redis (`multiple` and `cluster`) the queue now follows the rules it has on SQLite. The first two change what an app
sees:

- **`attempts` is how many times a job may run in total, also when its process is killed or does not reach Redis for 30
  seconds.** bullmq ran such a job once more without counting it, so one with the default single attempt could run
  twice. It now fails as `jobStalled` and goes to `onFailed`. A process that was only cut off from Redis, or stood still
  that long, may then still finish the first run. Give a job `attempts: 2` if it is to run again after a crash. One with
  several attempts is no longer given up after its second crash.
- **`job.attemptsMade` is the number of the run, `1` during the first.** It was `0` there. A handler that adds one to it
  on Redis has to stop doing so.
- A job that fails for good is logged with its stack. It left no line.

A job can take a `Binary` argument. Bytes were stored in a form the worker refused, so every such job failed. Those
already waiting in that form run as well. An argument the worker would refuse now throws where the job is queued.

API-compatible: `QueueAdaptor.drain` and `ScheduleAdaptor.halt` are optional, so an adaptor of your own stops as it did
until it has them. `BullQueue`, `SolidQueue` and `Scheduler` have them, and `BullQueue` a `leaseMs`. `killAt` of the
messages `leaving` and `shutdown` is optional too.
