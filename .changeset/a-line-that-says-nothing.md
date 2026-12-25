---
"akanjs": patch
---

An `untilAnswered` read goes on over a line that only loses its packets. No request fails on such a line, so each try ran
out of time like one sent to a slow server, and after two or three minutes the read gave up a server it had never
reached. A try that hears nothing is now followed by one small request to `/_akan/app/health`: only when that is
answered does the try count as one of the three late ones.

A store action called with `untilAnswered: true` shows no error message when it fails, since nobody asked for it; the
failure is logged, and the action rejects as before. `Load.Units` reading a stale list again, or taking its list back
from another page, showed such a message. Both now read once more when the line is back or the tab is shown, as a live
list does.

A proxy's own 503 page keeps the wait its `Retry-After` names. `retry` sent the next try after half a second and more.
A wait longer than what is left of the call's `timeout` ends the call at once, as a wait named by the app does.
