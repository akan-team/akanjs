---
"akanjs": patch
"@akanjs/devkit": patch
---

Signal tests can look for what two callers break. `AKAN_TEST_INTERLEAVE=1 akan test <app>` lets the other callers go
first at every database, cache and queue statement, as a statement that crosses a network does. On SQLite a call used to
run from its first read to its last write undisturbed in a test, so a row read by two calls and saved by both lost one of
the changes only on Postgres, with a second process or under load. It is off unless set, and only a test reads it.
