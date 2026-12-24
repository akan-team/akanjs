---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A signal test no longer has to sleep. `configureSignalTest({ holdJobs: true })` keeps cron, interval and timeout jobs
from running by themselves, so none writes in the middle of a test, and `runInternal` still runs one.
`await joined((policy) => fetch.subscribeX(room, onData, policy))` from `akanjs/test` resolves once the server has
accepted the subscription, with what leaves the room, so the next publish is heard; a refusal or five seconds without an
answer fails the test.

API-compatible: `akanjs/test` gains `joined`, `TestServerOptions` and `SignalTestOptions` gain `holdJobs`, and
`ScheduleResolver` gains `holdClockJobs`.
