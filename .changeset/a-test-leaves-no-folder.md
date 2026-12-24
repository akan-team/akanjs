---
"akanjs": patch
---

`ConformanceEnv` and `TestServer` leave no folder in the system's temp folder. A driver, a cache or a server's data that
nobody closed stayed there, tens of megabytes each, whenever a test failed, a run was stopped, or a script that had opened
one was killed. What is still open is now closed as the test file ends, a Postgres schema dropped with it, and SIGTERM,
SIGINT, SIGHUP and SIGALRM remove the folders before they end the process. `bun test` calls no `exit` listener, which is
what `TestServer`'s data folder waited for.
