---
"akanjs": minor
---

An `internal` job's `enabled` also takes a function, asked when a server registers its jobs, so it can depend on configuration the boot fills in (an app role, for one). Signal tests can list the test server's jobs with `getScheduledJobs()`, each with whether this server schedules it and why not. A server warns when its event loop stalled past `AKAN_EVENT_LOOP_LAG_WARN_MS` (default 1000; `0` turns it off) since the last metrics sample. `Semaphore` is exported from `akanjs/server`, with `running` and `waiting` counts. These only widen or add declarations; no upgrade step is needed.
