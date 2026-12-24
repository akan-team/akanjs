---
"akanjs": patch
---

In `libs/util`, notifications to iPhones keep arriving after a quiet spell. A router or load balancer drops an idle
connection without closing it, and every push sent over it then timed out until the server restarted. `ApnsClient` now
checks a connection that was idle for 30 seconds before it sends, leaves one a push timed out on, and sends once more when
Apple refused a push unread. A signing key it cannot use is answered as a failed send instead of an error.
