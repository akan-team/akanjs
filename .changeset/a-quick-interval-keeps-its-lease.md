---
"akanjs": patch
---

An `interval()` with a period below five seconds no longer runs on two servers at once after one of them stood still for a
moment. The lease that lets one server run it lasted a single period and was renewed every third of one, so with a period
of a second a pause of 700 ms was enough. It lasts five seconds at least while the job runs, and ends with the period
once the job is done, so the runs keep their pace. When a server dies in the middle of such a run, another takes over
after five seconds at most, where it was one period.

A cron, an interval or a `once` init whose lease went to another server while it ran says so in the log, once. It was
not told before. The run itself goes on.
