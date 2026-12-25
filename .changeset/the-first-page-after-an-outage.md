---
"akanjs": patch
---

The first page after a Postgres outage is whole. A page reads several things at once, and while one statement finds out
whether Postgres is back, the others wait for its outcome instead of being refused beside it: for at most the first
250 ms of that try, and no longer than the call's `timeout` or until its caller has left.
