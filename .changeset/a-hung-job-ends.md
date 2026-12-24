---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`cron`, `interval`, `timeout`, `initialize`, `destroy` and `process` honour their `timeout` option, which was accepted
and ignored. Past it the run fails with `jobTimeout`: it is logged and reported, its lease is let go, a queue job spends
that attempt, and the next run starts. The handler is not stopped, so the next run may find it still at work. If an
internal of yours already names a `timeout`, check that its work fits in it. Without one there is no limit, as before,
and a `cron` or `interval` still running at its next tick now says so once.

`cron("0 0 * * *", { timeZone: "America/New_York" })` reads the expression in that zone. Without it a cron runs in the
server's own, as before: the image `akan build` writes is set to `Asia/Seoul`, so a deployed app runs its crons on Korean
time unless `docker: { env: { TZ: "UTC" } }` in `akan.config.ts` says otherwise.

`setErrorReporter` also gets each failed run of an internal, with `internal:<key>` as its `endpoint`, whatever it threw.
The log line of a failed schedule carries the stack.

What a handler throws after its `timeout` was answered is logged and reported under the call's trace id. It was lost.

`interval()` and `timeout()` of 24.8 days or more wait that long. They ran hundreds of times a second, or at once. An
endpoint's `timeout`, `sleep`, a toast's `duration`, `useInterval`, `useDebounce`, `useThrottle` and the waits set in
`akan.config.ts` or the environment had the same limit, and no longer fire at once past it.

API-compatible: `timeZone` is a new optional option of `cron()` and of `ScheduleAdaptor.registerCron`.
