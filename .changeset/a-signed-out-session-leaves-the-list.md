---
"akanjs": patch
---

In `libs/shared`, an account that signs in and out often no longer gets slower at it. A session that was signed out
stayed in the list of its account until its token would have expired, which is 30 days. Every sign-in reads each
session of that list once and every sign-out twice, so an account of a test, a shared screen or a monitor that had
signed in and out 1,500 times cost 4,500 reads of the cache each time. A session now leaves the list as it ends, and
those an earlier version left there go at the account's next sign-out.

API-compatible: no declaration changed. What `listRefreshSessions` answers is the same, since it told of live sessions
alone.
