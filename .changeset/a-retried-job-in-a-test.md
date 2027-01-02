---
"akanjs": patch
---

In a signal test on SQLite, a job runs again after its `backoff`, and a job with a `delay` once that is over. The test
server looked for such jobs once a minute, so a test that waited a few seconds for the second run of a failed job gave
up before it. On Postgres and Redis, and in a running app, they ran on time.
