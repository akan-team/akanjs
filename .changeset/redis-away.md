---
"akanjs": patch
---

A server in `multiple` or `cluster` lives through a Redis that is gone, hangs or restarts. A call that needs Redis waits
3 seconds at most instead of 10 or without end, and the next ones are answered at once until it is back. A cached
endpoint is worked out as if nothing were cached, a rate limit is counted by each process, and a job or a cache call of
your own answers 503: `databaseUnreachable` with `Retry-After` when nothing was stored, `databaseUnanswered` when it may
be.

A connection whose other end vanished without a word is noticed within 15 seconds and made anew, so live subscriptions no
longer go quiet for hours. A job whose answer was lost is stored once, not twice. A schedule that falls due during an
outage runs once it is over instead of being skipped, and a write to a demoted primary goes to the new one.

API-compatible: `RedisCache` gains `link` and `BullQueue` takes it from there; an app that extends either changes nothing.
