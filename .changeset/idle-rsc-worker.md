---
"@akanjs/devkit": patch
"akanjs": patch
---

`AKAN_RSC_WORKER_IDLE_SECONDS` stops the RSC worker of a production server that has rendered no page for that long, and
the next request that needs it starts it again and waits. It is off by default. The worker still starts at boot, so a
broken pages bundle fails the boot as before, and readiness stays up while the worker is stopped. The first page after
an idle spell pays for the worker's start.
