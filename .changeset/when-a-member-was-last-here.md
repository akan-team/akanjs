---
"akanjs": patch
---

In `libs/shared`, `User.lastLoginAt` says when a member was last here. Nothing wrote it after sign-up, so the hourly,
daily, weekly and monthly active users of `Summary` counted new accounts instead of active ones, and sorting users by
their last sign-in sorted them by age. A call made by a member's own browser or app now notes it, at most once in ten
minutes per member and without touching `updatedAt`; a call by an agent or over MCP does not. The counts of an existing
workspace rise as its members come back.

`User` gains indexes on `status` and `lastLoginAt`, and `Banner` one on `category`: the queries behind the summary and
the public banner list read every row.

API-compatible: `SelfSeen` is new in `@libs/shared/srvkit`.
