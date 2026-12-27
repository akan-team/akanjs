---
"akanjs": patch
---

`latestPer` answers the fields that `find` answers.

API-breaking: `latestPer` leaves a `field.secret` out, as `find` does. Where a service reads such a field from it, select
it: `find(query, { select: { token: true } })`.
