# summary Abstract
Keeps figures over several domains, as one active document and an archive over time.

## Rules
- The active summary is the one row whose type is `active`. Of several, only the latest is kept and the others are removed.
- Without an active summary, it is made from a real count (`makeSummary`), not from zeros, so that a change is added to a true
  value also in edge and local, where the cron is off.
- A period's archive is one row per period type and hour. Its id is made from both, so writing an hour twice stops at the primary
  key.
- A figure names the model and query it counts with getQueryMeta, and is counted by that query or changed by adding, taking away
  and moving.
- The figures of active users (hau, dau, wau, mau) count only accounts that finished signing up (active, dormant, restricted):
  a sign-up's draft has a `lastLoginAt` from the moment it is made.
- The number of fields grows, so an archive is written as a whole document, not field by field.
- Only an Admin reads the active summary and the periods. The active one is cached for a second.
- One request for periods answers at most `MAX_PAGE_SIZE` (500) rows, so a screen shows up to 500 hours or 500 days.

## Workflow
- A batch cron archives the result of summarize at intervals.
- An administrator can count everything again at once with recountSummary.
