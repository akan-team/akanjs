---
"akanjs": patch
---

A long backlog of background jobs no longer slows an app that runs without Redis. Taking the next job sorted every waiting
one, 50 ms at 100,000 waiting, in which the process answered nothing else and no other process could take a job. It now
takes under a millisecond however long the backlog is. Jobs run in the same order as before: the smallest priority first,
then the oldest.

The first boot adds an index to the jobs table.
