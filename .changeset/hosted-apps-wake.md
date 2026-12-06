---
"akanjs": minor
---

feat(akanjs): a host starts a stopped hosted app again for its cron jobs

A hosted app that stopped for being idle never ran its cron jobs until someone opened it. Now the host asks the app,
as it stops it, when it next has work, and starts it again shortly before then. The app stops once the job is done.

- Every `cron` wakes its app for its next tick by default.
- `cron(expr, { wake: false })` runs the job only while the app is up.
- `cron(expr, { wake() { return dueDateOrNull } })`, with `this` the internal, names when the job next has work. The
  app is started for the first tick at or after it, and `null` means no wake. Use it for a job that fires every
  minute, which would otherwise keep its app from ever resting.
- An `interval` or `timeout` runs only while the app is up.
- `ServerWake.watch(() => epochMsOrNull)` in `akanjs/service` names a wake time from code that is not a cron.
- An app whose next job is a few seconds away is left up for it rather than stopped and started.
- The host keeps each stopped app's wake time in its runtime folder (`akan-hosted-<id>.wake`), so a host that
  restarts still starts the app for it. A host that stops asks its running apps on the way down.

The built-in SQLite search-index optimize job is `wake: false`.

Upgrade: no step is needed. In `akanjs/service`, `health.ping` gains `idle` and `health.pong` gains `wakeAt`, both
optional; `ScheduleAdaptor.registerCron` takes `wake` in its option, so a custom schedule adaptor may read it.
