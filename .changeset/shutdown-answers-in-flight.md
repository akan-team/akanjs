---
"akanjs": patch
---

A server that is told to stop answers the requests it has already taken. Before, `SIGTERM` cut every one of them at once,
so each deploy failed the calls, uploads and pages that happened to be under way.

- The port closes to new callers at once, as before. What was taken is finished, streamed answers too, for up to half of
  `AKAN_SHUTDOWN_TIMEOUT_MS` (15 seconds by default), and the other half stays for the app's own cleanup. A server with
  nothing under way stops as fast as it did.
- A page still rendering can still call its own server: the port stays open on loopback until the last answer is out.
- An open `/_akan/app/logs` stream is not waited for. `akan start` still restarts at once after an edit.
- If time runs out, one warning says how many requests were left unanswered.

A container stopped with less grace than that (`docker stop` allows 10 seconds) can now be killed while a slow request is
finishing: give it more, or lower `AKAN_SHUTDOWN_TIMEOUT_MS`.
