---
"akanjs": patch
---

A `process` runs several jobs at once where it says so: `process(Boolean, { concurrency: 5 })` runs up to five jobs of
its name on each server, on SQLite and on Redis. The default stays 1, which runs them one after another. Anything but a
whole number from 1 is refused when the signal is declared.

A server that slept or stood still for longer than the 30 seconds of a job's lease goes on with the jobs it runs. On
Redis it failed such a job or ran it twice, at one job at a time as well.

API-compatible: `SignalOption` and `ProcessWorkerOptions` take an optional `concurrency`.
