---
"akanjs": patch
---

The cache and the job queue of a server without Redis no longer stop it while another process holds their SQLite file.

- A cache write, a lease, a job and a job's outcome wait in line for the lock while every other request is served. A
  wait longer than `solid.busyTimeoutMs` (still 5 seconds) answers 503 `databaseLocked` with a `Retry-After`.
- A finished job waits up to five minutes to have its outcome written, so a long lock no longer makes it run twice.
- A lease that had to wait for the lock lasts its whole time from when it was won, not from when it was asked for.
- Reading an entry that has run out never waits for the lock; the entry is removed by the next sweep.

API-breaking: `SolidQueue.claimJob` answers a promise; `await` it if you claim jobs yourself.
