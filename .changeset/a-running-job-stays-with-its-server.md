---
"akanjs": patch
---

On SQLite a job no longer fails or runs twice because the clock of its machine jumps, as after a laptop slept, a
virtual machine was paused or the time was set. Another server on the same file took such a job at once, before the one
that runs it had renewed its lease. A job whose server really died is found up to 30 seconds after the jump. One case is left: a
server that starts in the first seconds after the jump can still take the job.
