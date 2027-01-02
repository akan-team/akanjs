---
"akanjs": patch
---

The server of an app with many models no longer warns of slow statements each time it starts. On SQLite its tables are prepared one after another, and in an app with 170 of them the last ones had waited longer than `AKAN_LOG_SLOW_STATEMENT_MS` for the others: a handful of `SlowStatement` lines, each of a `BEGIN IMMEDIATE` that took 0 ms, at every start, and under `akan start` after every save that restarts the backend. What the tables wait for one another is no longer counted as a wait. A statement that waits for another one's transaction while the app runs is told of as before.

API-compatible: a class of the SQLite database has one method more; nothing that exists changed.
