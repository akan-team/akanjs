---
"akanjs": patch
---

A `process` runs several jobs at once where it says so: `process(Boolean, { concurrency: 5 })` runs up to five jobs of
its name on each server, on SQLite and on Redis. The default stays 1, which runs them one after another. Anything but a
whole number from 1 is refused when the signal is declared.

API-compatible: `SignalOption` and `ProcessWorkerOptions` take an optional `concurrency`.
