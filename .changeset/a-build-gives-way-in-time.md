---
"akanjs": patch
---

On Postgres, a server that builds an index looks five times a second whether a server of 4.0.0 starting next to it waits for
it, in place of twice, and gives way. Such a server fails its start with "deadlock detected" less often during a deploy.
