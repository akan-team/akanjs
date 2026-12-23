---
"akanjs": patch
---

A page that leaves a promise unhandled no longer takes the RSC worker down with every other page it was rendering. A
page that starts two reads and fails on the first is enough: the second one's rejection had nobody waiting, the worker
exited, and visitors of other pages got a 500 until the next worker was up. The rejection is now logged once as
`[rsc] unhandled rejection`, sent to the error reporter, and the worker goes on, as the server process does. A redirect,
a not-found or an aborted request nobody waited for is not logged. `AKAN_FATAL_UNHANDLED_REJECTION` still ends the
worker, as it ends the server.
